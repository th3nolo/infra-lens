import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { exportMarkdown } from "../src/core.mjs";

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
  t.after(() => rmSync(dir, { recursive: true, force: true }));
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

test("headless Studio renders all six tabs and bounds both lists for 20,000 rows", {
  skip: process.env.CHROME_BIN ? false : "Set CHROME_BIN to a dedicated test Chromium executable",
}, t => {
  const dir = scratch(t);
  const html = renderStudioHtml(large);
  const file = join(dir, "report.html");
  writeFileSync(file, html.replace("<body>", "<body><script>(" + checkStudio.toString() + ")();</script>"));
  const run = spawnSync(process.env.CHROME_BIN, [
    "--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
    "--user-data-dir=" + join(dir, "profile"), "--virtual-time-budget=12000", "--dump-dom",
    pathToFileURL(file).href + "#tab=iam",
  ], { encoding: "utf8", timeout: 35_000, maxBuffer: 2_000_000, windowsHide: true });
  assert.equal(run.status, 0, run.error?.message || run.stderr.slice(-500));
  const summary = run.stdout.match(/<pre>(\{[^<]+\})<\/pre>/);
  assert.ok(summary, "Browser did not complete the Studio interaction test");
  assert.deepEqual(JSON.parse(summary[1]), {
    tabs: ["topology", "capacity", "multicloud", "compliance", "markdown", "iam"], errors: [],
    rows: 200, checks: 200, last: "F19999", filtered: 200, id: "F1", sameChecklist: true,
    exports: [6667, 6667, 6667], identical: true,
  });
});
