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
  const { evidence, findings, project, vendored, environments } = snapshot;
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
  const listener = (file, line, role, protocol = "HTTP") =>
    assert.ok(evidence.goListeners.some(h => h.file === file && h.line === line && h.role === role && h.protocol === protocol),
      file + ":" + line + " " + role + " " + protocol);
  const engine = (name, file, line, component = ".") =>
    assert.ok(evidence.embeddedStores.some(h => h.engine === name && h.kind === "open" &&
      h.file === file && h.line === line && h.component === component), name + " at " + file + ":" + line);
  for (const scope of evidence.controlScopes) {
    if (!scope.subject.entry.endsWith(".go")) continue;
    assert.match(scope.rateLimit.skipReason, /Go.*verification/);
    assert.ok(project.appliedRules.skipped.some(r => r.rule === "rate-limiting" && r.entries.includes(scope.subject.entry)));
    assert.ok(!findings.some(f => rule(f) === "rate-limiting" && f.subject.entry === scope.subject.entry));
  }
  for (const h of evidence.goListeners.filter(h => h.role !== "application")) {
    assert.ok(!evidence.controlScopes.some(c => c.entrySignal?.file === h.file && c.entrySignal.line === h.line));
  }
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
    listener("src/shippingservice/main.go", 99, "application", "gRPC");
    listener("src/checkoutservice/main.go", 146, "application", "gRPC");
    assert.ok(project.appliedRules.applied.includes("rate-limiting"));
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
    assert.equal(project.stack, "Go + C");
    assert.equal(project.languageStatsAll["Node/TS"], 39);
    assert.equal(project.languageStatsExcluded["Node/TS"], 39);
    assert.equal(project.languageStats["Node/TS"] ?? 0, 0);
    assert.equal(vendored.trees.find(t => t.path.endsWith("/libsecp256k1")).owner, "crypto/secp256k1");
    assert.equal(evidence.go.packageCount, 204);
    assert.equal(evidence.go.imports.length, 1396);
    assert.equal(evidence.go.imports.reduce((sum, edge) => sum + edge.sites.length, 0), 3130);
    assert.equal(vendored.trees.reduce((sum, tree) => sum + tree.nativeFiles.length, 0), 114);
    assert.equal(vendored.enabled, false);
    assert.ok(!findings.some(f => rule(f).startsWith("native-calls:")));
    assert.equal(evidence.controlScopes.length, 3);
    for (const f of findings.filter(f => f.evidence.kind === "absent")) {
      assert.equal(f.evidence.attribution, "service");
      assert.equal(f.file, f.evidence.trigger.file + ":" + f.evidence.trigger.line);
      if (f.subject?.entry) assert.equal(f.evidence.file, f.subject.entry);
    }
    assert.ok(images.excluded.some(file => file.includes("libsecp256k1")));
    assert.ok(images.unresolved.some(b => b.workflow === ".gitea/workflows/release.yml" && b.line === 225));
    assert.equal(findings.find(f => rule(f) === "docker-ci").file, ".gitea/workflows/release.yml:225");
    assert.equal(project.kindSignal, "Network server detected at node/rpcstack.go:168");
    listener("node/rpcstack.go", 168, "application");
    listener("cmd/geth/snapshot.go", 326, "debug");
    listener("metrics/exp/exp.go", 65, "metrics");
    assert.ok(evidence.requestBounds.some(b => b.kind === "batch" && b.file === "node/node.go" && b.line === 105));
    const rpc = evidence.controlScopes.find(s => s.subject.entry === "node/rpcstack.go");
    assert.equal(rpc.rateLimit.status, "unknown");
    assert.equal(rpc.rateLimit.signal, undefined);
    assert.ok(evidence.goLimiters.some(h => h.status === "configured" && h.file === "p2p/dnsdisc/client.go"));
    engine("LevelDB", "ethdb/leveldb/leveldb.go", 123, "ethdb/leveldb");
    engine("Pebble", "ethdb/pebble/pebble.go", 359, "ethdb/pebble");
    assert.ok(!nodes.some(n => /^db-|^queue-/.test(n.id)));
  } else if (id === "caddy") {
    listener("modules/caddyhttp/app.go", 634, "application");
    listener("admin.go", 444, "administrative");
    listener("admin.go", 615, "administrative");
    assert.equal(project.kindSignal, "Network server detected at modules/caddyhttp/app.go:634");
    assert.ok(evidence.requestBounds.some(b => b.kind === "body bytes" && b.file === "modules/caddyhttp/requestbody/requestbody.go"));
  } else if (id === "prometheus") {
    listener("web/web.go", 799, "application");
    assert.equal(project.kindSignal, "Network server detected at web/web.go:799");
    assert.ok(project.appliedRules.applied.includes("iac"));
  } else if (id === "etcd") {
    listener("server/embed/serve.go", 201, "application", "gRPC");
    listener("server/embed/serve.go", 208, "application");
    listener("server/embed/etcd.go", 889, "metrics");
    engine("bbolt", "server/storage/backend/backend.go", 236, "server/storage/backend");
  } else if (id === "minio") {
    listener("internal/http/server.go", 132, "application");
    assert.ok(evidence.goLimiters.some(h => h.status === "configured" &&
      h.file === "internal/bucket/bandwidth/monitor.go" && h.line === 205));
    assert.equal(evidence.controlScopes[0].rateLimit.status, "unknown");
    assert.equal(evidence.controlScopes[0].rateLimit.signal, undefined);
  } else if (id === "nginx") {
    assert.match(controls.rateLimit.skipReason, /does not cover C\./);
  } else if (id === "redis") {
    assert.equal(image.file, "docker/Dockerfile.noble");
    assert.ok(!nodes.some(n => n.id === "queue-redis"));
  } else if (id === "flask") {
    // Absolute framework imports in documentation strings are examples.
    // The distribution declares the flask.cli:main command in pyproject.toml.
    assert.equal(project.kind, "cli");
    assert.equal(evidence.httpServer, false);
    assert.deepEqual(evidence.controlScopes, []);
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
  // Native observations with no established entry path stay in the inventory.
  const excluded = project.target.role === "service" ? 0 :
    spec.findings.filter(f => !project.target.entry || f.category !== "Native code").length;
  assert.equal(result.dispositions.inapplicable, excluded);
  assert.equal(result.outsideScope, spec.findings.length - scannerCount - excluded);
  for (const f of items) {
    const key = rule(f);
    if (["rate-limiting", "observability-otel"].includes(key)) assert.equal(f.subject.entry, project.target.entry);
    if (key === "docker-ci") assert.ok(f.subject.artifacts.includes(project.target.artifact));
    const blocker = key === "plan/availability" && profile === "one-host";
    const high = key.startsWith("plan/") || key === "nginx-security-headers" || (key === "rate-limiting" && profile !== "internal");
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
    run("scripts/verify-snapshot.mjs", raw, "--evidence-only");
    assert.equal(scan.project.coverage.total, project.files);
    assert.equal(scan.project.coverage.analyzed.length, project.analyzed);
    const counts = {};
    for (const f of scan.findings) {
      const key = rule(f).startsWith("native-calls:") ? "native" : rule(f);
      counts[key] = (counts[key] || 0) + 1;
    }
    assert.deepEqual(counts, project.rules);
    assert.equal(scan.project.kind, project.kind);
    checkEvidence(project, scan);
    assert.equal(dispatchTool(scan, "infra_cost").status, "NOT_ASSESSED");
    assert.equal(dispatchTool(scan, "infra_capacity").status, "NOT_ASSESSED");
    assert.deepEqual(dispatchTool(scan, "infra_scale").capacityTests, []);

    const quoted = join(tmp, "quoted.json");
    run(cli, "scan", source, "--org", org, "--name", name, "--include-excerpts", "--out", quoted);
    run("scripts/verify-snapshot.mjs", quoted);
    const verified = run(validator, quoted, "--strict", "--verify-source", "--source", source, "--revision", project.sha);
    // NGINX has no source-level service trigger for these two project
    // searches. All actual citations still require independent proof.
    const proofStatus = project.id === "nginx"
      ? /Evidence:\s+unverified .* 2 without independent proof/
      : /Evidence:\s+(verified|no citations)/;
    if (project.id === "nginx") {
      assert.deepEqual(scan.findings.filter(f => f.evidence.attribution === "project" && f.file === null).map(rule),
        ["iac", "observability-otel"]);
    }
    assert.match(verified, proofStatus);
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
    assert.match(proof, proofStatus);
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
    if (!isService) assert.equal(selected.total, 0, "Local consumers have no service work");
    outcomes.push([selected.decisions, external.decisions, noFallback.decisions]);
    rows.push([project.name, project.baseline.raw, scan.findings.length, project.baseline.actions, selected.total,
      external.total, noFallback.total, noFallback.decisions.blocker]);
  });
}

test("all sixteen projects retain the expected deployment outcomes", () => {
  assert.equal(new Set(corpus.map(project => project.repo)).size, 16);
  assert.equal(rows.length, 16);
  assert.equal(new Set(rows.map(row => row[0])).size, 16);
  const historical = corpus.filter(p => p.originalRaw != null);
  assert.equal(historical.length, 8);
  assert.equal(historical.reduce((n, p) => n + p.originalRaw, 0), 40);
  const totals = rows[0].slice(1).map((_, i) => rows.reduce((sum, row) => sum + row[i + 1], 0));
  assert.deepEqual(totals, [1156, 1099, 31, 30, 41, 41, 11]);
  const scenarios = ["Private, downtime accepted", "Public, fallback unknown", "Public, one host and no fallback"];
  const decisions = scenarios.map((_, i) => ["verify", "hardening", "blocker", "defect"]
    .map(status => outcomes.reduce((sum, result) => sum + result[i][status], 0)));
  assert.deepEqual(decisions, [[25, 5, 0, 0], [36, 5, 0, 0], [25, 5, 11, 0]]);
  const summary = [
    "## Open-source regression results", "",
    "Baseline measurements use bd25be4 on the same commits and deployment plans. Current results come from this run.",
    "Raw counts cover each repository. Actions cover the selected internal service or local use.",
    "Both public profiles require host-loss tolerance. Only the last one explicitly rules out a fallback.",
    "Blockers apply to that hypothetical design. Libraries and the CLI keep their local roles throughout.", "",
    "| Project | Baseline raw | Current raw | Baseline actions | Current actions | Public | One host without fallback | Design blockers |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...[...rows, ["Total", ...totals]].map(row => "| " + row.join(" | ") + " |"), "",
    "| Service assumptions | Verify | Harden | Block | Defect |", "| --- | ---: | ---: | ---: | ---: |",
    ...scenarios.map((name, i) => "| " + name + " | " + decisions[i].join(" | ") + " |"), "",
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
});
