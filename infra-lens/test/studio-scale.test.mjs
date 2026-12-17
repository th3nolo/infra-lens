import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { exportMarkdown, generateTickets, groupNativeFindings } from "../src/core.mjs";
import { buildResources } from "../src/mcp-server.mjs";
import { scanRepository } from "../src/scanner.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const example = JSON.parse(readFileSync(new URL("../examples/acme-saas.json", import.meta.url)));
const findings = Array.from({ length: 20_000 }, (_, i) => ({
  id: "F" + i, sev: i % 2 ? "medium" : "low", category: "Review", repo: i % 4 ? "app" : "aux",
  title: i % 3 ? "Check alpha" : "Check beta", file: "src/file.c:" + (i + 1),
  evidence: { kind: "present", file: "src/file.c", line: i + 1 },
  nodeIds: [], impact: "Check the impact", fix: "Check the fix",
}));
const large = { ...example, findings, checklist: findings.map(f => ({ id: f.id, label: f.fix, done: false })) };

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "infra-studio-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }));
  return dir;
}

test("Studio compresses large specs losslessly and supports plain single-file exports", () => {
  const html = renderStudioHtml(large);
  const payload = html.match(/await unpackStudioSpec\("([A-Za-z0-9+/=]+)"\)/);
  assert.ok(payload);
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(payload[1], "base64"))), large);
  assert.ok(Buffer.byteLength(html) < 1_000_000);
  assert.doesNotMatch(html, /<script[^>]*\bsrc=/i);
  assert.doesNotMatch(renderStudioHtml(large, { compress: false }), /DecompressionStream/);
  const small = { ...example, note: "</ScRiPt ><div>not markup</div>" };
  const plain = renderStudioHtml(small);
  assert.doesNotMatch(plain, /DecompressionStream|<div>not markup/);
  assert.equal(JSON.parse(plain.match(/let SPEC = (.*);/)[1]).note, small.note);
});

test("the offline report shows its escaped title before unpacking payloads over 512 KiB", () => {
  const spec = { ...example, locale: "es", project: { ...example.project, name: "Demo <A> & B" }, note: "" };
  const limit = 512 * 1024;
  spec.note = "x".repeat(limit - Buffer.byteLength(JSON.stringify(spec)));
  assert.doesNotMatch(renderStudioHtml(spec), /DecompressionStream/);
  spec.note += "é";
  const html = renderStudioHtml(spec);
  const beforeScript = html.slice(0, html.indexOf("<script>"));
  assert.match(beforeScript, /role="status"><strong>Demo &lt;A&gt; &amp; B/);
  assert.match(beforeScript, /Abriendo el informe…/);
  assert.match(html, /await unpackStudioSpec\(/);
  assert.doesNotMatch(renderStudioHtml(spec, { compress: false }), /Abriendo el informe…/);
});

test("adding rule IDs keeps readable Markdown titles and groups differing titles by stable rule", () => {
  const rows = findings.slice(0, 201);
  const tagged = rows.map(f => ({ ...f, rule: { id: "check:" + f.title.split(" ")[1], version: 1 } }));
  const report = list => exportMarkdown({ ...example, findings: list });
  assert.equal(report(tagged), report(rows));

  const mixed = tagged.map(f => ({ ...f, rule: { id: "check:both", version: 1 } }));
  const counts = [...report(mixed).matchAll(/^\| (low|medium) \| check:both \| (\d+) \|/gm)];
  assert.equal(counts.length, 2);
  assert.equal(counts.reduce((sum, row) => sum + Number(row[2]), 0), rows.length);
});

test("short reports disclose totals, group by rule, and retain full findings on request", t => {
  const md = exportMarkdown(large);
  assert.match(md, /20000 findings.*medium 10000.*low 10000/);
  assert.match(md, /--full-findings/);
  assert.match(md, /src\/file\.c:\d+/);
  assert.ok(Buffer.byteLength(md) < 500_000);
  const groups = [...md.matchAll(/^\| (low|medium) \| Check (alpha|beta) \| (\d+) \|/gm)];
  assert.equal(groups.length, 4);
  assert.equal(groups.reduce((sum, row) => sum + Number(row[3]), 0), 20_000);
  const full = exportMarkdown(large, { fullFindings: true });
  assert.equal(full.match(/^\| F\d+ \|/gm).length, 20_000);
  assert.match(full, /src\/file\.c:20000/);
  const dir = scratch(t);
  const file = join(dir, "large.json"), out = join(dir, "report.md");
  writeFileSync(file, JSON.stringify(large));
  for (const [args, expected] of [[[], md], [["--full-findings"], full], [["--full-findings=false"], md]]) {
    const result = spawnSync(process.execPath, [cli, "export-md", "--spec", file, "--out", out, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(out, "utf8"), expected);
  }
  const atLimit = { ...large, findings: findings.slice(0, 200) };
  assert.equal(exportMarkdown(atLimit), exportMarkdown(atLimit, { fullFindings: true }));
});

function nativeSite(id, file, line, column, api = "example", sev = "medium", repo = "app") {
  return {
    id, file: file + ":" + line, category: "Native code", title: "Review " + api, repo, sev,
    evidence: { kind: "present", file, line, column, detail: api + "()" },
    fix: "Check the example", impact: "Review this example", nodeIds: [],
  };
}

test("MCP summary.md keeps the full table for grouped sites and large reports", () => {
  const pair = [nativeSite("A", "demo.h", 10, 4), nativeSite("B", "demo.h", 10, 26)];
  for (const input of [pair, findings.slice(0, 201)]) {
    const spec = { ...example, findings: input };
    const resources = buildResources(spec);
    const summary = resources.find(r => r.uri.endsWith("/summary.md")).read();
    const ids = md => [...md.matchAll(/^\| (\w+) \| (?:MEDIUM|LOW) \|/gm)].map(m => m[1]);
    assert.deepEqual(ids(exportMarkdown(spec)), []);
    assert.deepEqual(ids(summary), input.map(f => f.id));
    assert.equal(summary, exportMarkdown(spec, { fullFindings: true }));
  }
});

test("ticket exports distinguish two native sites on the same line", () => {
  const spec = { ...example, findings: [nativeSite("A", "demo.h", 10, 4), nativeSite("B", "demo.h", 10, 26)] };
  const expected = ["demo.h:10:4", "demo.h:10:26"];
  const { tickets } = generateTickets(spec);
  assert.deepEqual(tickets.map(t => t.evidence), expected);
  const resources = buildResources(spec);
  for (const format of ["jira-csv", "linear-csv", "md"]) {
    const text = generateTickets(spec, { format });
    assert.deepEqual([...text.matchAll(/Finding ID:\*\* (\w+)/g)].map(m => m[1]), ["A", "B"]);
    assert.deepEqual([...text.matchAll(/Code Evidence:\*\* `([^`]+)`/g)].map(m => m[1]), expected);
    assert.deepEqual([...text.matchAll(/verified against `([^`]+)`/g)].map(m => m[1]), expected);
    if (format !== "md") {
      const file = format === "jira-csv" ? "/tickets-jira.csv" : "/tickets-linear.csv";
      assert.equal(resources.find(r => r.uri.endsWith(file)).read(), text);
    }
  }
  assert.deepEqual(spec.findings.map(f => f.file), ["demo.h:10", "demo.h:10"]);
});

test("tickets preserve existing references without a usable native location", () => {
  const site = nativeSite("A", "demo.h", 10, 4);
  const input = [
    { ...site, evidence: undefined },
    { ...site, id: "B", evidence: { kind: "absent", file: "demo.h" } },
    nativeSite("C", "demo.h", 11, undefined),
    nativeSite("D", "demo.h", 12, 0),
    { ...site, id: "E", category: "Review", file: "authored reference" },
    { ...site, id: "F", evidence: { ...site.evidence, file: "" } },
    { ...site, id: "G", evidence: { ...site.evidence, line: 0 } },
  ];
  assert.deepEqual(generateTickets({ findings: input }).tickets.map(t => t.evidence), input.map(f => f.file));
});

test("native groups keep every ID and column, including mixed levels and repeated lines", () => {
  const input = [
    nativeSite("A", "a|b.h", 10, 4),
    nativeSite("B", "a|b.h", 10, 8, "other"),
    nativeSite("C", "a|b.h", 10, 26, "example", "low"),
    nativeSite("D", "a|b.h", 11, 3),
    nativeSite("E", "a|b.h", 11, 3, "example", "low", "vendor"),
    nativeSite("F", "other.h", 11, 3),
    findings[0], findings[1],
    { ...findings[2], category: "Native code" },
  ];
  const snapshot = structuredClone(input);
  const rows = groupNativeFindings(input);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map(r => r.first.id), ["A", "B", "E", "F", "F0", "F1", "F2"]);
  assert.deepEqual(rows[0].sites, [input[0], input[2], input[3]]);
  assert.equal(rows[0].lines.size, 2);
  assert.deepEqual([...rows[0].levels], [["medium", 2], ["low", 1]]);
  const spec = { ...example, findings: input };
  const md = exportMarkdown(spec);
  assert.match(md, /a\\\|b\.h/);
  assert.match(md, /medium × 2.*low × 1.*example\(\).* 3 \| 2 \|.*10:4.*10:26.*11:3/);
  assert.match(md, /\| F0 \|/);
  assert.match(md, /\| F2 \|/);
  assert.match(exportMarkdown({ ...spec, locale: "es" }), /Apariciones.*Líneas/);
  const full = exportMarkdown(spec, { fullFindings: true });
  assert.deepEqual([...full.matchAll(/^\| (\w+) \| (?:MEDIUM|LOW) \|/gm)].map(m => m[1]), input.map(f => f.id));
  assert.match(full, /a\\\|b\.h:10:26/);
  assert.deepEqual(input, snapshot);
});

test("200 and 201 occurrences group by file consistently and full exports keep all sites", () => {
  const input = Array.from({ length: 201 }, (_, i) =>
    nativeSite("X" + i, "u" + Math.floor(i / 2) + ".c", 1, 2 + i % 2));
  for (const count of [200, 201]) {
    const spec = { ...example, findings: input.slice(0, count) };
    const md = exportMarkdown(spec);
    const rows = [...md.matchAll(/^\| .*example\(\).* \| (\d+) \| 1 \|/gm)];
    assert.equal(rows.length, Math.ceil(count / 2));
    assert.equal(rows.reduce((sum, m) => sum + Number(m[1]), 0), count);
    assert.equal(exportMarkdown(spec, { fullFindings: true }).match(/^\| X\d+ \|/gm).length, count);
  }
});

// Runs in the exported Studio, with no test framework or runtime dependency.
function checkStudio() {
  const result = { tabs: [], errors: [] };
  window.addEventListener("error", e => result.errors.push(e.message));
  const one = selector => document.querySelector(selector);
  const count = selector => document.querySelectorAll(selector).length;
  const rows = "#findings-page tbody tr";
  const finish = () => {
    const node = document.createElement("pre");
    node.textContent = JSON.stringify(result);
    document.body.replaceChildren(node);
  };
  const timer = setInterval(() => {
    if (!window.__infraLens || !one("#app [data-tab]")) return;
    clearInterval(timer);
    try {
      for (const tab of ["topology", "capacity", "multicloud", "compliance", "markdown", "iam"]) {
        one('[data-tab="' + tab + '"]').click();
        if (one('[data-tab].active')?.dataset.tab === tab && one("#app > :nth-child(2)")) result.tabs.push(tab);
      }
      result.rows = count(rows);
      result.checks = count("#checklist-page [data-check]");
      one('#findings-page [data-pager="last"]').click();
      result.last = one(rows + ":last-child td").textContent;
      const search = one("#finding-search");
      const checklist = one("#checklist-page input");
      const severity = one("#sev-filter");
      severity.value = "medium";
      severity.dispatchEvent(new Event("change"));
      search.value = "alpha";
      search.dispatchEvent(new Event("input"));
      setTimeout(async () => {
        try {
          result.filtered = count(rows);
          result.id = one(rows + " td")?.textContent;
          result.sameChecklist = one("#checklist-page input") === checklist;
          // Inspect the local exports without downloading files or using the clipboard.
          const downloads = [];
          let markdown = "";
          URL.createObjectURL = blob => { downloads.push(blob.text()); return "about:blank"; };
          HTMLAnchorElement.prototype.click = () => {};
          Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { markdown = text; } } });
          for (const action of ["export-jira", "export-linear", "copy-tickets-md"]) {
            one('[data-action="' + action + '"]').click();
          }
          const files = [...await Promise.all(downloads), markdown];
          const ids = files.map(text => [...text.matchAll(/Finding ID:\*\* (F\d+)/g)].map(m => m[1]));
          result.exports = ids.map(list => list.length);
          result.identical = ids.every(list => list.join(",") === ids[0].join(","));
        } catch (err) {
          result.errors.push(err.message);
        } finally {
          finish();
        }
      }, 250);
    } catch (err) {
      result.errors.push(err.message);
      finish();
    }
  }, 20);
}

const browserTest = {
  skip: process.env.CHROME_BIN ? false : "Set CHROME_BIN to a dedicated test Chromium executable",
};

function runStudio(t, spec, check) {
  const dir = scratch(t);
  const html = renderStudioHtml(spec);
  const file = join(dir, "report.html");
  writeFileSync(file, html.replace("<body>", "<body><script>(" + check.toString() + ")();</script>"));
  const run = spawnSync(process.env.CHROME_BIN, [
    "--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
    "--user-data-dir=" + join(dir, "profile"), "--virtual-time-budget=12000", "--dump-dom",
    pathToFileURL(file).href + "#tab=iam",
  ], { encoding: "utf8", timeout: 35_000, maxBuffer: 2_000_000, windowsHide: true });
  assert.equal(run.status, 0, run.error?.message || run.stderr.slice(-500));
  const summary = run.stdout.match(/<pre>(\{[^<]+\})<\/pre>/);
  assert.ok(summary, "Browser did not complete the Studio interaction test");
  return JSON.parse(summary[1]);
}

test("headless Studio opens a Go group and returns to the package navigator", browserTest, t => {
  const dir = scratch(t);
  writeFileSync(join(dir, "go.mod"), "module example.test/m\n");
  for (let i = 0; i < 22; i++) {
    const group = "g" + i;
    for (const p of ["a", "b"]) mkdirSync(join(dir, group, p), { recursive:true });
    writeFileSync(join(dir, group, "a", "a.go"), 'package a\nimport "example.test/m/' + group + '/b"');
    writeFileSync(join(dir, group, "b", "b.go"), "package b\n");
  }
  const spec = scanRepository(dir, "sample");
  const output = runStudio(t, spec, function checkPackages() {
    const result = { errors: [] };
    const one = selector => document.querySelector(selector);
    window.addEventListener("error", e => result.errors.push(e.message));
    const timer = setInterval(() => {
      if (!window.__infraLens || !one("#app [data-tab]")) return;
      clearInterval(timer);
      try {
        one('[data-tab="topology"]').click();
        result.cards = document.querySelectorAll(".build-overview .node-group").length;
        const group = one(".build-overview [data-drill-view]");
        group.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        result.children = document.querySelectorAll(".canvas-svg .node-group").length;
        result.library = one(".canvas-svg").textContent.includes("Library package");
        result.edges = document.querySelectorAll(".canvas-svg .edge-group").length;
        one('[data-action="drill-up"]').click();
        result.back = Boolean(one(".build-overview [data-drill-view]"));
      } catch (error) { result.errors.push(error.message); }
      const summary = document.createElement("pre");
      summary.textContent = JSON.stringify(result);
      document.body.replaceChildren(summary);
    }, 20);
  });
  assert.deepEqual(output, { errors: [], cards: 9, children: 2, library: true, edges: 1, back: true });
});

test("headless Studio renders all six tabs and bounds both lists for 20,000 rows", browserTest, t => {
  assert.deepEqual(runStudio(t, large, checkStudio), {
    tabs: ["topology", "capacity", "multicloud", "compliance", "markdown", "iam"], errors: [],
    rows: 200, checks: 200, last: "F19999", filtered: 200, id: "F1", sameChecklist: true,
    exports: [6667, 6667, 6667], identical: true,
  });
});

test("offline impact inspector distinguishes a quoted link from inference and renders source as text", browserTest, t => {
  const spec = structuredClone(example);
  const env = spec.environments[spec.defaultEnv];
  const edge = env.edges.find(e => e.from === "api" && e.to === "db");
  edge.evidence = { kind: "manifest", file: "demo.json", line: 5, excerpt: "<b>literal</b>" };
  env.nodes.find(n => n.id === "api").owner = "@org/platform";
  function checkImpact() {
    const timer = setInterval(() => {
      if (!window.__infraLens || !document.querySelector('[data-tab="topology"]')) return;
      clearInterval(timer);
      document.querySelector('[data-tab="topology"]').click();
      window.__infraLens.toggleBlastMode("db");
      const panels = [...document.querySelectorAll(".blast-evidence")];
      const cited = panels.find(panel => panel.querySelector("summary").textContent === "demo.json:5");
      const output = {
        quote: cited?.querySelector("pre")?.textContent === "<b>literal</b>",
        escaped: !cited?.querySelector("pre b"),
        owner: cited?.textContent.includes("@org/platform"),
        inferred: panels.some(panel => panel.querySelector("summary").textContent === "Inferred"),
        unverified: document.body.textContent.includes("without observed dependents"),
      };
      const result = document.createElement("pre");
      result.textContent = JSON.stringify(output);
      document.body.replaceChildren(result);
    }, 20);
  }
  assert.deepEqual(runStudio(t, spec, checkImpact), {
    quote: true, escaped: true, owner: true, inferred: true, unverified: true,
  });
});

function checkNativeGroups() {
  const one = s => document.querySelector(s);
  const count = s => document.querySelectorAll(s).length;
  const result = { errors: [] };
  window.addEventListener("error", e => result.errors.push(e.message));
  function nextUpdate(node) {
    return new Promise(resolve => {
      const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
      observer.observe(node, { childList: true });
    });
  }
  const timer = setInterval(async () => {
    if (!window.__infraLens || !one("#findings-page")) return;
    clearInterval(timer);
    try {
      const group = "details[data-sites]";
      result.rows = count("#findings-page tbody tr");
      result.summary = one(group + " summary").textContent;
      result.initial = count(".native-sites li");
      const opened = nextUpdate(one(group + " .site-page"));
      one(group + " summary").click();
      await opened;
      result.visible = count(".native-sites li");
      one(group + ' [data-pager="last"]').click();
      result.last = one(".native-sites li:last-child").textContent;
      const severity = one("#sev-filter");
      severity.value = "medium";
      severity.dispatchEvent(new Event("change"));
      result.filtered = one(group + " summary").textContent;
      result.closed = count(".native-sites li");
      // Read the ticket text at the clipboard boundary. The other browser
      // test covers both CSV downloads and this action on ungrouped data.
      let text = "";
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async value => { text = value; } } });
      one('[data-action="copy-tickets-md"]').click();
      const ids = [...text.matchAll(/Finding ID:\*\* (N\d+)/g)].map(m => m[1]);
      result.exported = ids.length;
      result.ordered = ids.every((id, i) => id === "N" + (i * 2));
      const refs = [...text.matchAll(/Code Evidence:\*\* `([^`]+)`/g)].map(m => m[1]);
      result.locations = refs.length === ids.length && refs.every((ref, i) => ref === "demo.h:" + (i + 1) + ":3");
      const search = one("#finding-search");
      const refreshed = nextUpdate(one("#findings-page"));
      search.value = "N19998";
      search.dispatchEvent(new Event("input"));
      await refreshed;
      result.single = one("#findings-page tbody td").textContent;
      result.ref = one("#findings-page .native-file").textContent;
    } catch (err) {
      result.errors.push(err.message);
    } finally {
      const pre = document.createElement("pre");
      pre.textContent = JSON.stringify(result);
      document.body.replaceChildren(pre);
    }
  }, 20);
}

test("a single 20,000-site file has paged locations and exports all filtered IDs", browserTest, t => {
  const sites = findings.map((_, i) => nativeSite("N" + i, "demo.h", 1 + Math.floor(i / 2),
    i % 2 ? 15 : 3, "example", i % 2 ? "low" : "medium"));
  const spec = { ...example, findings: sites.concat(nativeSite("X", "other.h", 1, 2, "other", "low")) };
  assert.deepEqual(runStudio(t, spec, checkNativeGroups), {
    errors: [], rows: 2, summary: "20000 occurrences · 10000 lines", initial: 0, visible: 25,
    last: "N19999lowL10000:15", filtered: "10000 occurrences · 10000 lines", closed: 0,
    exported: 10000, ordered: true, locations: true, single: "N19998", ref: "demo.h:10000:3",
  });
});
