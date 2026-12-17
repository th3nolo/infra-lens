import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { withAssessment, assessmentView } from "../src/assessment.mjs";
import { dispatchTool, whyFinding, queryFindings, queryChecklist, exportMarkdown, generateTickets } from "../src/engine.mjs";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { validateEvidence } from "../src/evidence-integrity.mjs";
import { buildResources } from "../src/mcp-server.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { scanRepository } from "../src/scanner.mjs";

function fixture(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "infra-lens-p0-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }));
  for (const [file, source] of Object.entries(files)) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  return dir;
}

const plan = { profiles: [
  { id: "local", component: ".", role: "service", environment: "dev", exposure: "private", availability: "downtime-accepted" },
  { id: "api", component: ".", role: "service", environment: "prod", exposure: "public",
    stage: "planned", availability: "survive-host-loss", servingHosts: 1, fallback: false,
    topologyEvidence: { repo: "ops", file: "plan.yaml:1-2" } },
  { id: "unknown", component: ".", environment: "stage", availability: "survive-host-loss", servingHosts: 1 },
  { id: "worker", role: "batch", recovery: "Resume in 4 hours", retention: "Retain 10 days" },
  { id: "sdk", role: "library" }, { id: "offline", role: "cli" },
] };
function subject(t) {
  const dir = fixture(t, { "package.json": '{"name":"api"}', "main.js": "import http from 'node:http'\nhttp.createServer(handler).listen(9000,'0.0.0.0')" });
  return scanRepository(dir, "api");
}
const query = (s, profile, extra = {}) => queryFindings(s, { profile, ...extra });
const check = (s, profile, id) => query(s, profile).findings.find(f => f.rule?.id === id);

test("the same immutable observations support private, public, unknown, library, CLI and worker targets", t => {
  const raw = subject(t);
  const initial = JSON.stringify(raw);
  const spec = withAssessment(raw, plan);
  assert.equal(queryFindings(raw).decisions.blocker, 0);
  assert.equal(query(spec, "api").decisions.blocker, 1);
  assert.equal(query(spec, "local").decisions.blocker, 0);
  assert.equal(query(spec, "unknown").decisions.blocker, 0);
  assert.equal(query(spec, "unknown").profiles[0].origins.exposure, "unknown");
  assert.equal(query(spec, "api").profiles[0].origins.exposure, "supplied");
  assert.equal(query(spec, "sdk").total, 0);
  assert.equal(query(spec, "offline").total, 0);
  assert.equal(query(spec, "worker").findings.some(f => f.id === "plan/recovery"), true);
  assert.equal(check(spec, "worker", "rate-limiting"), undefined);
  assert.equal(check(spec, "local", "rate-limiting").assessment.priority, "medium");
  assert.equal(check(spec, "api", "rate-limiting").assessment.priority, "high");
  assert.equal(check(spec, "api", "iac").assessment.status, "verify");
  assert.equal(queryFindings(spec, { env: "prod" }).decisions.blocker, 1);
  const untraced = withAssessment(raw, { profiles: [{ id: "entry", entry: "package.json", role: "service" }] });
  assert.ok(query(untraced, "entry").findings.some(f => f.id === "plan/entry"));
  const union = query(spec, "all");
  assert.equal(union.total, raw.findings.length + 2);
  assert.equal(new Set(union.findings.map(f => f.id)).size, union.total);
  assert.equal(check(spec, "all", "iac").decisions.sdk.status, "inapplicable");
  assert.equal(JSON.stringify(raw), initial);
  assert.throws(() => query(spec, "not-a-profile"), /No matching/);
  assert.throws(() => withAssessment(raw, { profiles: [plan.profiles[0], plan.profiles[0]] }), /duplicate/);
  assert.throws(() => withAssessment(raw, { profiles: [{ id: "x", component: "imaginary" }] }), /unknown component/);
});

test("host-loss rehearsals identify the target without directing a live disruption", t => {
  const profiles = [
    { ...plan.profiles[1], id: "one-host", environment: "production" },
    { ...plan.profiles[2], id: "preview", environment: "staging" },
    { id: "unassigned", component: ".", availability: "survive-host-loss" },
  ];
  const spec = withAssessment(subject(t), { profiles });
  const availability = rows => rows.find(f => f.id === "plan/availability");
  const all = availability(query(spec, "all").findings);
  for (const { id, environment } of profiles) {
    const opts = { profile: id };
    const row = availability(query(spec, id).findings);
    const text = row.assessment.check;
    const target = environment ? id + " (" + environment + ")" : id;
    assert.ok(text.includes("isolated copy of profile " + target + "."));
    assert.doesNotMatch(text, /In staging,|In production,|undefined/);
    assert.equal(row.assessment.status, id === "one-host" ? "blocker" : "verify");
    assert.equal(text.includes("Provide an independent fallback"), id === "one-host");
    assert.equal(row.fix, text);
    assert.equal(all.decisions[id].check, text);
    assert.ok(exportMarkdown(spec, opts).includes(text));
    const ticket = dispatchTool(spec, "infra_tickets", opts).tickets.find(t => t.findingId === row.id);
    assert.deepEqual(ticket.checks, [text]);
    for (const format of ["jira-csv", "linear-csv"]) {
      assert.ok(generateTickets(spec, { ...opts, format }).includes(text));
    }
  }
  assert.equal(all.assessment.check, all.decisions["one-host"].check);
  assert.ok(exportMarkdown(spec, { profile: "all" }).includes(all.assessment.check));
});

test("saved history is portable and a second plan cannot silently drop an existing review", t => {
  const raw = subject(t);
  raw.scanMeta.repoPath = "/home/operator/work";
  const enriched = withAssessment(raw, { ...plan, reviews: [review("R", [])] });
  assert.ok(!("repoPath" in enriched.scanMeta));
  assert.equal(raw.scanMeta.repoPath, "/home/operator/work");
  assert.throws(() => withAssessment(enriched, plan), /Keep the existing review/);
  assert.equal(whyFinding(enriched, "R").assessment.evidence.revision, "rev1");
  for (const file of ["plan.yml:5-2", "../plan.yml:1", "plan.yml:0"]) {
    const api = { ...plan.profiles[1], topologyEvidence: { file } };
    assert.throws(() => withAssessment(raw, { profiles: [api] }), /source location/);
  }
});

test("profiles distinguish actions, out-of-scope listeners and resolved decisions across exports", t => {
  const raw = scanRepository(fixture(t, {
    "services/api/package.json": '{"name":"my-api"}', "services/api/web.js": "import express from 'express'\nconst app = express()\napp.listen(8000)",
    "services/admin/package.json": '{"name":"admin"}', "services/admin/web.js": "import express from 'express'\nconst app = express()\napp.listen(9000)",
  }), "two");
  const api = { ...plan.profiles[0], component: "services/api", entry: "services/api/web.js" };
  const s = withAssessment(raw, { profiles: [api, { id: "repo" }] });
  const result = query(s, "local");
  assert.equal(result.outsideScope, 2);
  assert.equal(result.total + result.outsideScope, raw.findings.length);
  assert.equal(query(s, "repo").outsideScope, 0);
  assert.equal(query(s, "all").outsideScope, 0);
  assert.match(exportMarkdown(s), /2 repository observations outside/);
  assert.equal(assessmentView(s).activeAssessment.excluded.length, 0);
  const ticket = generateTickets(s).tickets.find(t => t.findingId === check(s, "local", "iac").id);
  assert.equal(ticket.decision, "verify");
  assert.equal(ticket.originalSeverity, "high");
  assert.equal(ticket.priority, "Medium");
  assert.match(ticket.description, /Locate the release definition/);
  assert.doesNotMatch(ticket.description, /Fix implemented/);
  assert.equal(generateTickets(withAssessment(subject(t), plan), { profile: "api" }).tickets
    .find(t => t.findingId === "plan/availability").issueType, "Task");
});

test("inferences never manufacture an outage, and a supplied control only resolves a matching scope", t => {
  const raw = subject(t);
  const base = plan.profiles[1];
  for (const overrides of [{ servingHosts: 2 }, { fallback: true }, { topologyEvidence: null }, { origins: { fallback: "inferred" } }]) {
    const s = withAssessment(raw, { profiles: [{ ...base, ...overrides }] });
    assert.equal(query(s, "api").decisions.blocker, 0);
  }
  const controls = [
    { component: ".", rule: "iac", evidence: { file: "infra/release.yaml:5", repo: "ops" }, reason: "Release definition in platform repo" },
    { component: ".", rule: "rate-limiting", entry: "main.js", environment: "prod",
      evidence: { file: "infra/gateway.yaml:3", repo: "ops" }, reason: "Gateway forwards the limited route to main.js" },
  ];
  const s = withAssessment(raw, { profiles: [{ ...base, controls }, { ...plan.profiles[0], controls }] });
  assert.equal(query(s, "api").dispositions.mitigated, 2);
  assert.equal(query(s, "local").dispositions.mitigated, 1);
  const id = raw.findings.find(f => f.rule.id === "iac").id;
  assert.equal(whyFinding(s, id, { profile: "api" }).assessment.evidence.repo, "ops");
  assert.equal(query(s, "api", { decision: "mitigated", includeResolved: true }).total, 2);
  assert.ok(!queryChecklist(s, { profile: "api" }).items.some(i => i.id === id));
});

function review(id, refs) {
  return { id, refs, replaces: Boolean(refs.length), status: "verify", sev: "medium",
    title: "Check recovery " + id, impact: "Restores may exceed the window", fix: "Test restore",
    rationale: "A separate platform owns recovery", condition: "Recovery within 4h", check: "Record elapsed time",
    file: "runbook.md:4-5", repo: "ops", revision: "rev1", counterEvidence: [{ file: "logs.txt:3", repo: "ops" }] };
}

test("an enriched split, merge and manual addition retain source identity, dissent and reclassification", t => {
  const raw = subject(t);
  const [a, b, c] = raw.findings.map(f => f.origin.ref);
  const reviews = [review("R1", [a]), review("R2", [a]), review("R3", [b, c]), review("R4", [])];
  const original = withAssessment(raw, { profiles: plan.profiles.slice(0, 1), reviews });
  const s = JSON.parse(JSON.stringify(original));
  assert.equal(queryFindings(s).total, 4);
  assert.equal(queryFindings(s).dispositions.superseded, 3);
  assert.equal(whyFinding(s, "R1").origin.kind, "enriched");
  assert.equal(whyFinding(s, "R3").sources.length, 2);
  assert.equal(whyFinding(s, "R4").origin.kind, "manual");
  assert.equal(whyFinding(s, "R1").sources[0].severity, "high");
  assert.equal(whyFinding(s, "R1").assessment.counterEvidence[0].file, "logs.txt:3");
  assert.equal(whyFinding(s, "R1").scanMeta.snapshotId, raw.scanMeta.snapshotId);
  assert.equal(whyFinding(s, raw.findings[0].id).assessment.status, "superseded");
  assert.equal(whyFinding({ findings: [{ id: "old", file: "unknown" }] }, "old").origin.kind, "unknown");
  assert.deepEqual(validateEvidence(s).errors, []);
  assert.throws(() => withAssessment(raw, { ...plan, snapshotId: "other" }), /different snapshot/);
  assert.throws(() => withAssessment(raw, { ...plan, reviews: [review("R", ["S1"])] }), /reference/);
  assert.throws(() => withAssessment(raw, { ...plan, reviews: [{ ...reviews[0], status: "blocker" }] }), /demonstrated/);
  assert.throws(() => withAssessment(raw, { ...plan, reviews: [review("S1", [])] }), /duplicate/);
  const reordered = { ...s, findings: [...s.findings].reverse() };
  assert.deepEqual(whyFinding(reordered, "R3").sources, whyFinding(s, "R3").sources);
});

test("a citation and an old severity alone cannot promote a manual claim to a blocker", t => {
  const facts = { findings: [{ id: "F1", sev: "critical", title: "Exclusive data lock", file: "lock.go:1",
    impact: "A second writer cannot open the same data.", fix: "Add a standby" }] };
  const saved = withAssessment(facts, { profiles: [{ id: "batch", role: "batch", availability: "downtime-accepted" }] });
  assert.equal(queryFindings(saved).urgentVerifications, 1);
  assert.equal(queryFindings(saved, { priority: "high", decision: "verify" }).total, 1);
  const why = whyFinding(saved, "F1");
  assert.equal(why.origin.kind, "unknown");
  assert.equal(why.rule, null);
  assert.equal(why.severity.level, "critical");
  assert.equal(why.assessment.status, "verify");
  assert.equal(why.assessment.priority, "high");
  assert.doesNotMatch(queryChecklist(saved).items[0].label, /Add a standby/);
  const raw = subject(t);
  const supplied = { ...review("operator-review", []), confidence: "high", requirement: "Independent capacity",
    demonstrated: "The plan specifies one host and no fallback", sev: "critical", status: "blocker" };
  assert.equal(queryFindings(withAssessment(raw, { ...plan, reviews: [supplied] })).decisions.blocker, 1);
  assert.throws(() => withAssessment(raw, { ...plan, reviews: [{ ...supplied, status: "hardening" }] }), /critical/);
  const defect = { ...supplied, sev: "medium", status: "defect" };
  assert.equal(queryFindings(withAssessment(raw, { ...plan, reviews: [defect] })).decisions.defect, 1);
});

test("all profiles separates independent deployment targets and preserves uncertain roles", t => {
  const raw = subject(t);
  const a = { ...plan.profiles[1], entry: "main.js" };
  const b = { ...a, id: "other", entry: "package.json", fallback: true };
  const c = { id: "possible", role: "library", origins: { role: "inferred" } };
  const s = withAssessment(raw, { profiles: [a, b, c] });
  const targets = query(s, "all").findings.filter(f => f.id.startsWith("plan/availability"));
  assert.equal(targets.length, 2);
  assert.equal(query(s, "possible").total, raw.findings.length);
  for (const f of targets) {
    const result = whyFinding(s, f.id, { profile: f.origin.profile });
    assert.equal(result.assessment.status, f.assessment.status);
    assert.equal(result.subject.entry, f.subject.entry);
  }
});

test("CLI, MCP, Markdown, resources, checklist and exports agree on the selected profile", t => {
  const snapshot = subject(t);
  const dir = fixture(t, { "raw.json": JSON.stringify(snapshot), "plan.json": JSON.stringify(plan) });
  const raw = join(dir, "raw.json"), out = join(dir, "assessed.json");
  function cli(...args) {
    const result = spawnSync(process.execPath, ["infra-lens/bin/infra-lens.mjs", ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  cli("assess", "--spec", raw, "--plan", join(dir, "plan.json"), "--out", out);
  assert.deepEqual(JSON.parse(readFileSync(raw, "utf8")), JSON.parse(JSON.stringify(snapshot)));
  const s = JSON.parse(readFileSync(out, "utf8"));
  for (const profile of ["local", "api", "sdk", "all"]) {
    const args = ["--spec", out, "--profile", profile];
    const answer = JSON.parse(cli("findings", ...args, "--json"));
    assert.deepEqual(answer, JSON.parse(JSON.stringify(dispatchTool(s, "infra_findings", { profile }))));
    assert.equal(answer.total, JSON.parse(cli("checklist", ...args, "--json")).total);
    assert.equal(answer.total, generateTickets(s, { profile }).tickets.length);
    assert.equal(cli("export-md", ...args).trim(), exportMarkdown(s, { profile }).trim());
    assert.match(exportMarkdown(s, { profile }), new RegExp("blocker " + answer.decisions.blocker));
    for (const f of answer.findings) {
      assert.equal(dispatchTool(s, "infra_why_finding", { profile, findingId: f.id }).assessment.status, f.assessment.status);
    }
  }
  const resources = buildResources(s);
  const ndjson = resources.find(r => r.uri.endsWith("findings.ndjson"));
  assert.equal(ndjson.read().trim().split("\n").length, query(s, "local").total);
  assert.equal(JSON.parse(cli("why", "plan/availability", "--spec", out, "--profile", "api")).assessment.status, "blocker");
});

test("standalone Studio switches decisions and counts without reloading the scan", {
  skip: process.env.CHROME_BIN ? false : "Set CHROME_BIN to a dedicated test Chromium executable",
}, t => {
  const s = withAssessment(subject(t), plan);
  function interact() {
    const timer = setInterval(() => {
      const select = document.getElementById("deployment-profile");
      if (!select) return;
      clearInterval(timer);
      const seen = [];
      for (const key of ["local", "api", "sdk", "all"]) {
        const input = document.getElementById("deployment-profile");
        input.value = key;
        input.dispatchEvent(new Event("change"));
        seen.push([key, document.getElementById("profile-total")?.textContent,
          document.querySelector(".metric-val")?.textContent.trim(),
          document.getElementById("findings-page")?.textContent.includes("host-loss requirement")]);
      }
      document.body.innerHTML = "<pre>" + JSON.stringify(seen) + "</pre>";
    }, 30);
  }
  const dir = fixture(t, { "view.html": renderStudioHtml(s).replace("<body>", "<body><script>(" + interact.toString() + ")();</script>") });
  const res = spawnSync(process.env.CHROME_BIN, ["--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
    "--user-data-dir=" + join(dir, "profile"), "--virtual-time-budget=8000", "--dump-dom", pathToFileURL(join(dir, "view.html")).href + "#tab=iam"],
    { windowsHide: true, encoding: "utf8", timeout: 35000, maxBuffer: 3000000 });
  assert.equal(res.status, 0, res.stderr.slice(-300));
  const seen = JSON.parse(res.stdout.match(/<pre>(\[[^<]+)<\/pre>/)?.[1] || "[]");
  assert.equal(seen.length, 4);
  for (const [id, label, blockers, hasBlocker] of seen) {
    const q = query(s, id);
    assert.equal(Number.parseInt(label), q.total);
    assert.equal(Number(blockers), q.decisions.blocker);
    assert.equal(hasBlocker, q.decisions.blocker > 0);
  }
});
