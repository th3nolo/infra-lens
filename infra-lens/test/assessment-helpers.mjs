import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const examplePath = "infra-lens/examples/acme-saas.json";
export const example = () => JSON.parse(readFileSync(examplePath, "utf8"));

export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "infra-report-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}

export function strict(t, spec, expected) {
  const file = join(scratch(t), "case.json");
  writeFileSync(file, JSON.stringify(spec));
  const run = spawnSync(process.execPath, [".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs",
    file, "--strict"], { windowsHide: true, encoding: "utf8" });
  assert.equal(run.status, expected ? 1 : 0, run.stdout + run.stderr);
  if (expected) assert.match(run.stdout, expected);
}

export function cli(...args) {
  const run = spawnSync(process.execPath, ["infra-lens/bin/infra-lens.mjs", ...args], { windowsHide: true, encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return run.stdout;
}

export function performanceExample() {
  const spec = example();
  spec.scaling.estimates = [
    { id: "cache", kind: "model", metric: "buffer", configured: 1024, cap: 256, unit: "MiB",
      workload: "monthly import", conditions: "one process", derivation: "One shared budget capped by the buffer" },
    { id: "traffic", kind: "assumption", metric: "request rate", value: 100, unit: "requests/s",
      workload: "checkout", conditions: "launch peak", source: "Illustrative launch forecast" },
  ];
  const serving = { metric: "latency", statistic: "p99", unit: "ms", environment: "pilot", workload: "checkout", tier: "small" };
  const batch = { metric: "jobs on time", denominator: "jobs submitted", unit: "%", environment: "pilot",
    workload: "monthly import", tier: "small" };
  const observed = { start: "2026-01-01T12:00:00Z", end: "2026-01-01T12:10:00Z", evidence: "Example run 41", samples: 1000 };
  spec.scaling.capacityTests = [
    { id: "service", name: "Checkout latency", target: { ...serving, operator: "<", value: 150, minSamples: 500 },
      run: { ...serving, ...observed, value: 135 } },
    { id: "batch", name: "Completion by deadline", target: { ...batch, operator: ">=", value: 99 },
      run: { ...batch, ...observed, value: 99 } },
  ];
  return spec;
}

export function ticketExample() {
  const spec = example();
  const [recovery, cli, legacy] = spec.findings;
  Object.assign(recovery, {
    title: 'Verify "cold" recovery, before launch', file: "requirements.md:4", sev: "critical",
    impact: "The launch requires recovery within 30 minutes.", fix: "Rehearse the restore.",
    work: { type: "verification", owner: "operator", component: 'Reports, "archive"', scope: "deployment",
      environment: "staging", checks: ["Restore a test backup and verify data integrity.", "Record elapsed time against 30 minutes."] },
  });
  Object.assign(cli, {
    title: "CLI reports success on invalid input", file: "cli.test.ts:52", sev: "low",
    impact: "The documented exit status is 2. A failing test reproduces 0.", fix: "Return exit status 2.",
    work: { type: "defect", owner: "maintainer", component: "argument parser", scope: "upstream",
      environment: "CLI 1.2.3", checks: ["Add a failing regression test.", "Verify exit status 2 on invalid input."] },
  });
  legacy.title = "BUG! Fix immediately";
  legacy.sev = "critical";
  return spec;
}

export function operationExample(worker = false) {
  const component = worker ? "Example import worker" : "Example catalog API";
  const version = worker ? "2.4.0" : "1.6.1";
  const args = worker ? ["--run", "--peer=[::1]:9090"] : ["--listen-host", "127.0.0.1", "--listen-port=9000"];
  const verification = worker
    ? { kind: "progress", metric: "completed jobs", method: "Count completions with backlog", windowSeconds: 120 }
    : { kind: "freshness", metric: "catalog data", method: "Read the newest item timestamp", maxAgeSeconds: 60 };
  const options = worker ? [
    { name: "--run", format: "switch" },
    { name: "--peer", format: "endpoint", required: true, requires: "--run" },
    { name: "--legacy-peer", format: "endpoint", obsolete: true },
  ] : [
    { name: "--listen-host", format: "host", required: true },
    { name: "--listen-port", format: "port", required: true },
    { name: "--announce", format: "host", prefix: "external:" },
  ];
  return {
    component, version, prerequisites: ["Use the isolated rehearsal environment."],
    action: worker ? "Start the import consumer" : "Apply the listener settings",
    expectedOutcome: worker ? "Jobs advance" : "Current data is available",
    disruptive: true, rollback: "Restore the previous configuration and verify service.", verification, args,
    contract: { component, version, options, kind: worker ? "help" : "parser",
      source: worker ? "Worker 2.4.0 supplied help, lines 4-7" : "Catalog 1.6.1, flags.ts:10-18" },
    observation: {
      component, version, metric: verification.metric, args: [...args], exitCode: 0, source: "Illustrative run 42",
      observedAt: "2026-01-01T12:00:00Z", ping: true,
      ...(worker ? { windowStart: "2026-01-01T11:58:00Z", pending: 4, completed: 12 } : { newestAt: "2026-01-01T11:59:30Z" }),
    },
  };
}
