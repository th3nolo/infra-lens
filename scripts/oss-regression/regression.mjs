import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatchTool, exportMarkdown, generateTickets, queryChecklist, queryFindings } from "../../infra-lens/src/engine.mjs";
import { corpus, materialize, verifyTree } from "./sources.mjs";

const cli = "infra-lens/bin/infra-lens.mjs";
const validator = ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs";
const read = path => JSON.parse(readFileSync(path, "utf8"));
const run = (...args) => execFileSync(process.execPath, args, {
  windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 90_000,
});
const rule = f => f.rule?.id || f.id;

function planFor({ target }, snapshotId) {
  const inventory = { id: "inventory", role: "maintainer" };
  if (target.role !== "service") {
    return { snapshotId, defaultProfile: "consume", profiles: [{ id: "consume", ...target, environment: "local" }, inventory] };
  }
  const service = { ...target, stage: "planned" };
  const external = { ...service, environment: "production", exposure: "public", availability: "survive-host-loss", servingHosts: 1 };
  return {
    snapshotId, defaultProfile: "internal", profiles: [
      { id: "internal", ...service, environment: "internal", exposure: "private", availability: "downtime-accepted" },
      { id: "public", ...external },
      { id: "one-host", ...external, fallback: false, topologyEvidence: { repo: "operator", file: "example-design.yaml:1-4" } },
      inventory,
    ],
  };
}

function checkEvidence({ id, target, codeowners }, snapshot) {
  const { evidence, findings, project, environments } = snapshot;
  const nodes = environments.detected.nodes;
  const ownerFiles = project.coverage.analyzed.filter(path => /(^|\/)CODEOWNERS$/.test(path));
  assert.deepEqual(ownerFiles, codeowners ? [codeowners.file] : []);
  if (codeowners) {
    const matched = nodes.filter(n => n.owner && n.ownerSource?.file === codeowners.file);
    assert.equal(matched.length, codeowners.matchedNodes);
  }
  const controls = evidence.controlScopes.find(s => s.subject.entry === target.entry);
  const images = evidence.imageCoverage;
  const image = images.artifacts.find(a => a.file === target.artifact);
  if (id === "fastapi") {
    const route = dispatchTool(snapshot, "infra_path", { from: "client", to: "db-pg" });
    assert.equal(route.hopCount, 3);
    assert.ok(route.edges.every(e => e.inferred && e.reason && !e.evidence));
    assert.equal(controls.otel.status, "conditional");
    assert.equal(image.pullRequest, "configured");
    assert.equal(image.success, "unobserved");
    assert.ok(image.builds.some(b => b.workflow.endsWith("/test-docker-compose.yml") &&
      b.events.includes("pull_request") && b.compose?.service === "backend"));
  } else if (id === "kuma") {
    assert.ok(nodes.some(n => n.id === "queue-redis"));
    assert.ok(!nodes.some(n => n.id === "queue-rmq")); // @testcontainers/rabbitmq is dev-only.
    const route = dispatchTool(snapshot, "infra_path", { from: "pkg-uptime-kuma", to: "queue-redis" });
    assert.equal(route.hopCount, 1);
    assert.equal(route.edges[0].reference.file, "package.json");
    assert.equal(route.edges[0].inferred, true);
    assert.equal(route.edges[0].evidence, undefined);
    assert.equal(controls.rateLimit.signal.file, "server/rate-limiter.js");
    assert.equal(controls.rateLimit.status, "unknown");
    const job = image.builds.find(b => b.workflow.endsWith("/build-docker-pr-test.yml"));
    assert.deepEqual(job.events.slice().sort(), ["schedule", "workflow_dispatch"]);
    assert.equal(image.pullRequest, "unknown");
  } else if (id === "boutique") {
    assert.equal(controls.otel.status, "conditional");
    const { guard, startup, provider } = controls.otel.signal;
    assert.deepEqual([guard, startup, provider], [113, 115, 189].map(line => ({ file: target.entry, line })));
  } else if (id === "compose") {
    assert.equal(new Set(evidence.controlScopes.map(s => s.subject.entry)).size, 19);
    assert.equal(controls.subject.component, target.component);
    const proxy = findings.find(f => rule(f) === "nginx-proxy-buffering");
    assert.equal(proxy.evidence.detail, "proxy_pass http://loadbalancer;");
  } else if (id === "express") {
    assert.ok(!nodes.some(n => n.id === "queue-redis")); // connect-redis is dev-only.
  } else if (id === "geth") {
    assert.ok(images.excluded.some(file => file.includes("libsecp256k1")));
    assert.ok(images.unresolved.some(b => b.workflow === ".gitea/workflows/release.yml" && b.line === 225));
    assert.equal(findings.find(f => rule(f) === "docker-ci").file, ".gitea/workflows/release.yml:225");
  } else if (id === "rg") {
    assert.equal(project.kind, "cli");
  }
}

function checkActions(spec, project, profile) {
  const options = { profile };
  const result = queryFindings(spec, options);
  const items = result.findings;
  const expected = [...project.selected];
  if (["public", "one-host"].includes(profile)) expected.push("plan/availability");
  assert.deepEqual(items.map(rule).sort(), expected.sort(), profile + " actions");
  const scannerCount = items.filter(f => f.origin.kind === "scanner").length;
  const excluded = project.target.role === "service" ? 0 : spec.findings.length;
  assert.equal(result.dispositions.inapplicable, excluded);
  assert.equal(result.outsideScope, spec.findings.length - scannerCount - excluded);
  for (const f of items) {
    const key = rule(f);
    if (["rate-limiting", "observability-otel"].includes(key)) assert.equal(f.subject.entry, project.target.entry);
    if (key === "docker-ci") assert.ok(f.subject.artifacts.includes(project.target.artifact));
    const blocker = key === "plan/availability" && profile === "one-host";
    const high = key.startsWith("plan/") || (key === "rate-limiting" && profile !== "internal");
    assert.equal(f.assessment.status, blocker ? "blocker" : key === "observability-otel" ? "hardening" : "verify");
    assert.equal(f.assessment.priority, blocker ? "critical" : high ? "high" : "medium");
    assert.equal(f.origin.kind, key.startsWith("plan/") ? "operator" : "scanner");
    const why = dispatchTool(spec, "infra_why_finding", { profile, findingId: f.id });
    assert.equal(why.scanMeta.snapshotId, spec.scanMeta.snapshotId);
    assert.deepEqual(why.origin, f.origin);
    assert.deepEqual(why.assessment, f.assessment);
  }
  const ids = items.map(f => f.id);
  assert.deepEqual(queryChecklist(spec, options).items.map(c => c.id), ids);
  const { tickets } = generateTickets(spec, options);
  assert.deepEqual(tickets.map(t => t.findingId), ids);
  assert.equal(new Set(tickets.map(t => t.workId)).size, ids.length);
  assert.equal(generateTickets(spec, { ...options, scope: "upstream" }).total, 0);
  assert.equal(generateTickets(spec, { ...options, owner: "operator" }).total, ids.length);
  const environment = spec.assessmentPlan.profiles.find(p => p.id === profile).environment;
  for (const [i, ticket] of tickets.entries()) {
    const decision = items[i].assessment;
    assert.equal(ticket.issueType, "Task");
    assert.equal(ticket.workType, decision.status === "hardening" ? "hardening" : "verification");
    assert.equal(ticket.environment, environment);
    assert.equal(ticket.scope, "deployment");
    assert.ok(ticket.description.includes(decision.check));
    assert.equal(ticket.operationReview, undefined);
    if (items[i].evidence?.kind === "absent") assert.deepEqual(ticket.searchedScope, items[i].evidence.scope);
  }
  assert.ok(exportMarkdown(spec, options).includes("blocker " + result.decisions.blocker));
  return result;
}

test("reject a different project's tree even if both revisions are in the cache", () => {
  assert.throws(() => verifyTree({ ...corpus[0], tree: corpus[1].tree }), /tree mismatch/);
});

const rows = [];
const outcomes = [];
for (const project of corpus) {
  test(project.repo + " at " + project.sha.slice(0, 8), t => {
    const tmp = mkdtempSync(join(tmpdir(), "infra-lens-oss-"));
    t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
    const source = join(tmp, "source");
    materialize(project, source);

    const [org, name] = project.repo.split("/");
    const raw = join(tmp, "raw.json"), plan = join(tmp, "plan.json"), output = join(tmp, "assessed.json");
    run(cli, "scan", source, "--org", org, "--name", name, "--out", raw);
    const scan = read(raw);
    assert.equal(scan.project.coverage.total, project.files);
    assert.equal(scan.project.coverage.analyzed.length, project.analyzed);
    const counts = {};
    for (const f of scan.findings) {
      const key = rule(f).startsWith("native-calls:") ? "native" : rule(f);
      counts[key] = (counts[key] || 0) + 1;
    }
    assert.deepEqual(counts, project.rules);
    checkEvidence(project, scan);
    assert.equal(dispatchTool(scan, "infra_cost").status, "NOT_ASSESSED");
    assert.equal(dispatchTool(scan, "infra_capacity").status, "NOT_ASSESSED");
    assert.deepEqual(dispatchTool(scan, "infra_scale").capacityTests, []);

    const quoted = join(tmp, "quoted.json");
    run(cli, "scan", source, "--org", org, "--name", name, "--include-excerpts", "--out", quoted);
    const verified = run(validator, quoted, "--strict", "--verify-source", "--source", source, "--revision", project.sha);
    assert.match(verified, /Evidence:\s+(verified|no citations)/);
    if (project.id === "kuma") {
      const route = dispatchTool(read(quoted), "infra_path", { from: "pkg-uptime-kuma", to: "queue-redis" });
      assert.equal(route.edges[0].evidence.file, "package.json");
      assert.match(route.edges[0].evidence.excerpt, /"redis"\s*:/);
    }

    const input = planFor(project, scan.scanMeta.snapshotId);
    writeFileSync(plan, JSON.stringify(input));
    run(cli, "assess", "--spec", raw, "--plan", plan, "--out", output);
    const saved = read(output);
    assert.deepEqual(read(raw), scan);
    assert.deepEqual(saved.findings, scan.findings);
    assert.deepEqual(saved.scanMeta, scan.scanMeta);
    assert.deepEqual(saved.assessmentPlan, input);
    const proof = run(validator, output, "--strict", "--verify-source", "--source", source,
      "--revision", project.sha, "--source", "operator=infra-lens/examples");
    assert.match(proof, /Evidence:\s+(verified|no citations)/);
    assert.equal(queryFindings(saved, { profile: "inventory" }).total, scan.findings.length);
    const all = queryFindings(saved, { profile: "all" });
    assert.equal(new Set(all.findings.map(f => f.id)).size, all.total);

    const selected = checkActions(saved, project, input.defaultProfile);
    const isService = project.target.role === "service";
    const external = isService ? checkActions(saved, project, "public") : selected;
    const noFallback = isService ? checkActions(saved, project, "one-host") : selected;
    assert.equal(selected.decisions.blocker, 0);
    assert.equal(external.decisions.blocker, 0);
    assert.equal(noFallback.decisions.blocker, isService ? 1 : 0);
    const actual = JSON.parse(run(cli, "findings", "--spec", output, "--json"));
    assert.deepEqual(actual, JSON.parse(JSON.stringify(dispatchTool(saved, "infra_findings", {}))));
    assert.equal(actual.profile, input.defaultProfile);
    assert.equal(actual.total, selected.total);
    outcomes.push([selected.decisions, external.decisions, noFallback.decisions]);
    rows.push([project.name, project.before, scan.findings.length, selected.total,
      external.total, noFallback.total, noFallback.decisions.blocker]);
  });
}

test("all eight projects retain the expected deployment outcomes", () => {
  assert.equal(new Set(corpus.map(project => project.repo)).size, 8);
  assert.equal(rows.length, 8);
  assert.equal(new Set(rows.map(row => row[0])).size, 8);
  const totals = rows[0].slice(1).map((_, i) => rows.reduce((sum, row) => sum + row[i + 1], 0));
  assert.deepEqual(totals, [40, 96, 16, 21, 21, 5]);
  const scenarios = ["Private, downtime accepted", "Public, fallback unknown", "Public, one host and no fallback"];
  const decisions = scenarios.map((_, i) => ["verify", "hardening", "blocker", "defect"]
    .map(status => outcomes.reduce((sum, result) => sum + result[i][status], 0)));
  assert.deepEqual(decisions, [[12, 4, 0, 0], [17, 4, 0, 0], [12, 4, 5, 0]]);
  const summary = [
    "## Open-source regression results", "",
    "Before is the frozen 65aa82d scan. The remaining columns come from this run.",
    "Both public profiles require host-loss tolerance. Only the last one explicitly rules out a fallback.",
    "Blockers apply to that hypothetical design. Libraries and the CLI keep their local roles throughout.", "",
    "| Project | Before raw | Current raw | Internal or local | Public | One host without fallback | Design blockers |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...[...rows, ["Total", ...totals]].map(row => "| " + row.join(" | ") + " |"), "",
    "| Service assumptions | Verify | Harden | Block | Defect |", "| --- | ---: | ---: | ---: | ---: |",
    ...scenarios.map((name, i) => "| " + name + " | " + decisions[i].join(" | ") + " |"), "",
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
});
