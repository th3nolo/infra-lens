import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { scanRepository } from "../src/scanner.mjs";
import { estimateCost, exportMarkdown, generateTickets } from "../src/engine.mjs";
import { costHeadline } from "../src/pricing.mjs";
import { example, operationExample, performanceExample, scratch, ticketExample } from "./assessment-helpers.mjs";

const browser = { skip: process.env.CHROME_BIN ? false : "Set CHROME_BIN to a dedicated test Chromium executable" };

function studio(t, spec, check) {
  const dir = scratch(t);
  const file = join(dir, "assessment.html");
  function interact(run) {
    const one = selector => document.querySelector(selector);
    const downloads = {};
    const errors = [];
    window.addEventListener("error", e => errors.push(e.message));
    // Intercept only the download boundary. No file dialogs or clipboard access.
    window.Blob = class extends Blob {
      constructor(parts, opts) {
        super(parts, opts);
        downloads[opts?.type] = parts[0];
      }
    };
    HTMLAnchorElement.prototype.click = () => {};
    const timer = setInterval(() => {
      if (!one("#app [data-tab]")) return;
      clearInterval(timer);
      let value;
      try {
        value = run(one, downloads);
      } catch (e) { errors.push(String(e)); }
      document.body.innerHTML = "<pre>" + encodeURIComponent(JSON.stringify({ value, errors })) + "</pre>";
    }, 20);
  }
  const script = "<script>(" + interact.toString() + ")(" + check.toString() + ");</script>";
  writeFileSync(file, renderStudioHtml(spec).replace("<body>", "<body>" + script));
  const result = spawnSync(process.env.CHROME_BIN, [
    "--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
    "--user-data-dir=" + join(dir, "profile"), "--virtual-time-budget=10000", "--dump-dom",
    pathToFileURL(file).href + "#tab=capacity",
  ], { windowsHide: true, encoding: "utf8", timeout: 35_000, maxBuffer: 3_000_000 });
  assert.equal(result.status, 0, result.stderr.slice(-500));
  const record = result.stdout.match(/<pre>(%7B[^<]+)<\/pre>/);
  assert.ok(record, "Studio did not complete the interaction");
  const { errors, value } = JSON.parse(decodeURIComponent(record[1]));
  assert.deepEqual(errors, []);
  return value;
}

test("Studio keeps the headline, line items, provider scope and both downloads in sync", browser, t => {
  const spec = example();
  spec.project.costSummary = "Legacy budget of USD 1";
  const seen = studio(t, spec, (one, downloads) => {
    const results = [];
    function capture() {
      const label = one("#cost-headline").textContent;
      const badge = one("#cost-total-badge").textContent;
      const terms = one("#cost-coverage").textContent;
      const amounts = [...document.querySelectorAll("[data-cost-line] strong")].map(n => Number(n.textContent.slice(4)));
      one('[data-action="export-cost"]').click();
      one('[data-tab="markdown"]').click();
      one('[data-action="download-md"]').click();
      results.push({ label, badge, terms, amounts, cost: JSON.parse(downloads["application/json"]), md: downloads["text/markdown"] });
      one('[data-tab="capacity"]').click();
    }
    for (const id of ["starter", "pilot", "growth"]) {
      one('[data-action="cost-scenario"][data-val="' + id + '"]').click();
      capture();
    }
    const api = one("#cost-api-inst");
    api.value = "4";
    api.dispatchEvent(new Event("input"));
    capture();
    one('[data-action="cost-reset"]').click();
    capture();
    return results;
  });
  const options = [{ scenario: "starter" }, { scenario: "pilot" }, { scenario: "growth" },
    { scenario: "growth", apiInstances: 4 }, { scenario: "growth" }];
  assert.deepEqual(seen.map(s => s.cost.totalMonthlyUsd), [137, 231, 500, 538, 500]);
  for (const [i, item] of seen.entries()) {
    const result = estimateCost(spec, options[i]);
    assert.equal(item.label, costHeadline(result));
    assert.equal(item.badge, item.label);
    assert.match(item.terms, [/No SLA/, /Zonal SLA/, /Regional SLA/, /Regional SLA/, /Regional SLA/][i]);
    assert.deepEqual(item.amounts, result.lineItems.map(l => l.monthlyUsd));
    assert.deepEqual(item.cost, result);
    assert.equal(item.md, exportMarkdown(spec, { cost: options[i], fullFindings: true }));
  }
});

test("Studio leaves unknown prices incomplete and does not promote HA to a regional SLA", browser, t => {
  const spec = example();
  delete spec.costModel.queueHaMonthlyUsd;
  spec.capacityModel.tiers[2].sla = "No HA";
  delete spec.capacityModel.tiers[2].slaTier;
  const result = studio(t, spec, one => {
    one('[data-action="cost-scenario"][data-val="growth"]').click();
    return [one("#cost-headline").textContent, one("#cost-result-box").textContent, one("#cost-coverage").textContent];
  });
  assert.match(result[0], /Incomplete estimate/);
  assert.match(result[1], /Known subtotal USD 428/);
  assert.match(result[2], /SLA unknown/);
  assert.doesNotMatch(result[2], /Regional SLA/);
});

test("formula controls and reset use the same preset defaults as the CLI", browser, t => {
  const spec = example();
  spec.costModel = {
    mode: "formula", scenarios: [{ id: "small", label: "Small", jobs: 4 }, { id: "batch", label: "Batch" }],
    dimensions: [{ id: "jobs", label: "Jobs", type: "slider", default: 7, min: 0, max: 20 }],
    lineItems: [{ id: "work", terms: [{ dimension: "jobs", ratePerUnitUsd: 3 }] }],
  };
  const labels = studio(t, spec, one => {
    const headline = () => one("#cost-headline").textContent;
    const input = one('[data-cost-dim="jobs"]');
    input.value = "6";
    input.dispatchEvent(new Event("input"));
    const values = [headline()];
    one('[data-action="cost-reset"]').click();
    values.push(headline());
    one('[data-action="cost-scenario"][data-val="batch"]').click();
    return [...values, headline()];
  });
  assert.deepEqual(labels, [{ jobs: 6 }, {}, { scenario: "batch" }].map(p => costHeadline(estimateCost(spec, p))));
});

test("focused reviews explain omissions across all six tabs without inventing a runtime", browser, t => {
  for (const name of ["library", "batch"]) {
    const spec = JSON.parse(readFileSync(new URL("../examples/" + name + "-review.json", import.meta.url), "utf8"));
    const tabs = studio(t, spec, (one, downloads) => {
      const result = {};
      for (const tab of ["topology", "capacity", "multicloud", "iam", "compliance", "markdown"]) {
        one('[data-tab="' + tab + '"]').click();
        result[tab] = one("#app").textContent;
      }
      one('[data-action="download-md"]').click();
      result.download = downloads["text/markdown"];
      return result;
    });
    assert.equal(tabs.download, exportMarkdown(spec, { fullFindings: true }));
    assert.ok(tabs.topology.includes(spec.reviewScope.sections.topology.reason));
    assert.match(tabs.capacity, /Cost estimate · Not assessed/);
    assert.match(tabs.compliance, /Compliance · Not assessed/);
    assert.doesNotMatch(Object.values(tabs).join(" "), /undefined|\[object Object\]|Standard Tier|Zonal SLA|USD 0|--env /);
    if (name === "library") {
      assert.match(tabs.iam, /No findings in the reviewed scope/);
      assert.match(tabs.multicloud, /Hosting options · Not assessed/);
    } else {
      assert.match(tabs.iam, /The code review is pending/);
      assert.match(tabs.multicloud, /Internal platform/);
      assert.match(tabs.capacity, /Restore one partition/);
    }
  }
});

test("only matching observed targets receive a pass badge and Markdown follows the selected tier", browser, t => {
  const spec = performanceExample();
  spec.scaling.capacityTests.push(example().scaling.capacityTests[1]);
  spec.scaling.capacityTests[1].run.value = 90;
  const views = studio(t, spec, (one, downloads) => {
    const capture = () => {
      const results = [...document.querySelectorAll("[data-result]")].map(node => [node.dataset.result, node.classList.contains("badge-ok")]);
      const text = one("#app").textContent;
      one('[data-tab="markdown"]').click();
      one('[data-action="download-md"]').click();
      one('[data-tab="capacity"]').click();
      return { results, text, md: downloads["text/markdown"] };
    };
    const first = capture();
    one('[data-action="cap-tier"][data-val="standard"]').click();
    return [first, capture()];
  });
  assert.deepEqual(views[0].results, [["pass", true], ["fail", false], ["planned", false]]);
  assert.deepEqual(views[1].results, [["mismatch", false], ["mismatch", false], ["planned", false]]);
  assert.match(views[0].text, /effective 256 MiB/);
  assert.match(views[0].md, /\*\*pass\*\* · service/);
  assert.match(views[1].md, /\*\*mismatch\*\* · service/);
  assert.match(views[1].md, /selected tier standard/);
});

test("Studio shows repository evidence separately from deployment actions", browser, t => {
  const dir = scratch(t);
  writeFileSync(join(dir, "go.mod"), "module service\n");
  writeFileSync(join(dir, "main.go"), [
    'import ("net/http"; "go.etcd.io/bbolt"; "golang.org/x/time/rate")',
    'func main() {', 'bbolt.Open(path, mode, opts)', 'rate.NewLimiter(rate, burst)',
    'api.SetBatchLimits(batch, size)', 'http.ListenAndServe(":6060", nil)',
    'http.ListenAndServe(":8080", handler)', '}',
  ].join("\n"));
  const spec = scanRepository(dir, "service");
  const shown = studio(t, spec, one => {
    one('[data-tab="iam"]').click();
    const evidence = one("[data-repository-signals]");
    evidence.closest("details").querySelector("summary").click();
    return { text: evidence.innerText, visible: evidence.offsetHeight > 0, actions: one("#findings-page").innerText };
  });
  assert.equal(shown.visible, true);
  for (const text of ["bbolt · open · main.go:3", "rate.NewLimiter · main.go:4", "batch · main.go:5",
    "HTTP · debug · main.go:6", "HTTP · application · main.go:7", "Request-path enforcement requires verification."]) {
    assert.ok(shown.text.includes(text), shown.text);
  }
  assert.ok(!shown.actions.includes("Verify request limits"));
});

test("Studio routes operator, maintainer and reviewer exports to the same rows as the CLI", browser, t => {
  const spec = ticketExample();
  const files = studio(t, spec, (one, downloads) => {
    one('[data-tab="iam"]').click();
    const filter = one("#owner-filter");
    return ["operator", "maintainer", "reviewer"].map(owner => {
      filter.value = owner;
      filter.dispatchEvent(new Event("change"));
      const visible = one("#findings-page").textContent;
      one('[data-action="export-jira"]').click();
      const jira = downloads["text/csv"];
      one('[data-action="export-linear"]').click();
      return { owner, visible, jira, linear: downloads["text/csv"] };
    });
  });
  for (const { owner, visible, jira, linear } of files) {
    assert.ok(visible.includes(owner));
    assert.equal(jira, generateTickets(spec, { owner, format: "jira-csv" }));
    assert.equal(linear, generateTickets(spec, { owner, format: "linear-csv" }));
  }
});

test("Studio keeps a stale run, an unverified suggestion and a checked playbook distinct", browser, t => {
  const spec = example(), stale = operationExample(), unknown = operationExample(true), plan = operationExample(true);
  stale.observation.newestAt = "2026-01-01T11:00:00Z";
  delete unknown.contract;
  unknown.action = 'Literal <b id="operation-markup">example</b>';
  delete plan.observation;
  spec.findings[0].operation = stale;
  spec.findings[1].operation = unknown;
  spec.selfHosted = { operations: [{ ...plan, id: "worker" }] };
  const files = studio(t, spec, (one, downloads) => {
    one('[data-tab="iam"]').click();
    const failed = one('[data-operation-status="failed"]').textContent;
    const suggested = one('[data-operation-status="suggested"]').textContent;
    const markup = !!one("#operation-markup");
    one('[data-action="export-linear"]').click();
    one('[data-tab="multicloud"]').click();
    const checked = one('[data-operation-status="checked"]').textContent;
    one('[data-tab="markdown"]').click();
    one('[data-action="download-md"]').click();
    return { failed, suggested, checked, markup, csv: downloads["text/csv"], md: downloads["text/markdown"] };
  });
  assert.equal(files.markup, false);
  assert.match(files.failed, /Age 3600 s/);
  assert.match(files.suggested, /Input validation unknown/);
  assert.match(files.checked, /No observed run/);
  assert.equal(files.csv, generateTickets(spec, { format: "linear-csv" }));
  assert.equal(files.md, exportMarkdown(spec, { fullFindings: true }));
});

test("only a fixed fleet links price and capacity counts on load, edits and reset", browser, t => {
  for (const linkInstanceCounts of [true, false]) {
    const spec = example();
    spec.costModel.linkInstanceCounts = linkInstanceCounts;
    spec.capacityModel.rollingMultiplier = 3;
    const seen = studio(t, spec, one => {
      const rows = [];
      const capture = () => rows.push([Number(one("#cap-inst").value), Number(one("#cost-api-inst").value),
        Number(one("#cost-headline").textContent.match(/USD (\d+)/)[1]), one("#cap-result-box").textContent]);
      const change = (id, n) => {
        const el = one(id);
        el.value = n;
        el.dispatchEvent(new Event("input"));
      };
      capture();
      change("#cap-inst", 3);
      capture();
      change("#cost-api-inst", 4);
      capture();
      one('[data-action="cost-reset"]').click();
      capture();
      one('[data-action="cap-preset"][data-val="recommended"]').click();
      capture();
      return rows;
    });
    assert.deepEqual(seen.map(row => row.slice(0, 3)), linkInstanceCounts ?
      [[1, 1, 137], [3, 3, 213], [4, 4, 251], [1, 1, 137], [2, 2, 203]] :
      [[2, 1, 137], [3, 1, 137], [3, 4, 251], [3, 1, 137], [2, 1, 165]]);
    for (const [, , , label] of seen) {
      assert.match(label, /API ×3/);
      assert.doesNotMatch(label, /will fail/);
    }
  }
});
