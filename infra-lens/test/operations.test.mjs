import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { dispatchTool, exportMarkdown, generateTickets, queryFindings, querySelfHosted, whyFinding } from "../src/engine.mjs";
import { withAssessment } from "../src/assessment.mjs";
import { operationReview } from "../src/operations.mjs";
import { buildResources } from "../src/mcp-server.mjs";
import { cli, example, operationExample, scratch, strict } from "./assessment-helpers.mjs";

test("pinned split host and port, combined endpoint, required values, obsolete flags and gates", () => {
  const api = operationExample();
  const worker = operationExample(true);
  for (const step of [api, worker]) {
    assert.equal(operationReview(step).status, "observed");
    delete step.observation;
    assert.equal(operationReview(step).status, "checked");
  }
  const host = "--listen-host=127.0.0.1", port = "--listen-port=9000";
  for (const [step, args, message] of [
    [api, [host], /Missing required option --listen-port/],
    [api, [host, "--listen-port"], /needs a value/],
    [api, [host, "--listen-port=65536"], /expects a port/],
    [api, [host + ":9000", port], /host without a port/],
    [api, [host, port, "--announce=external:"], /needs a value/],
    [api, [host, port, "--announce=external:<ip>"], /needs a value/],
    [worker, ["--run", "--peer=localhost"], /expects host:port/],
    [worker, ["--run", "--peer=::1:1234"], /expects host:port/],
    [worker, ["--run", "--peer=[:::]:1234"], /expects host:port/],
    [worker, [...worker.args, "--legacy-peer=localhost:1234"], /obsolete/],
    [worker, ["--peer=localhost:1234"], /requires --run/],
  ]) {
    const review = operationReview({ ...step, args });
    assert.equal(review.status, "invalid", args.join(" "));
    assert.match(review.reason, message);
  }
  assert.equal(operationReview({ ...api, args: ["--listen-host=::1", port, "--announce=external:192.0.2.1"] }).status, "checked");
  assert.equal(operationReview({ ...worker, args: ["--run", "--peer", "example.test:443"] }).status, "checked");
  assert.equal(operationReview({ ...worker, args: [...worker.args, "--other"] }).validation, "unknown");
});

test("unknown versions, incomplete contracts, incompatible observations and missing rollback stay explicit", () => {
  const api = operationExample();
  for (const change of [
    { version: null }, { version: "latest" }, { version: "1.x" }, { version: "2.0.0" },
    { contract: null }, { contract: { ...api.contract, source: "" } }, { contract: { ...api.contract, component: "another" } },
  ]) {
    const result = operationReview({ ...api, ...change });
    assert.equal(result.status, "suggested");
    assert.equal(result.validation, "unknown");
    assert.equal(result.observation, "unknown");
  }
  for (const change of [
    { version: "2.0.0" }, { metric: "ping" }, { observedAt: null }, { exitCode: null }, { source: "" }, { args: [] },
  ]) {
    const review = operationReview({ ...api, observation: { ...api.observation, ...change } });
    assert.equal(review.status, "checked");
    assert.equal(review.observation, "unknown");
  }
  api.observation.exitCode = 1;
  assert.equal(operationReview(api).status, "failed");
  delete api.rollback;
  assert.match(operationReview(api).reason, /rollback/);
  api.disruptive = false;
  assert.equal(operationReview(api).validation, "checked");
});

test("a healthy ping cannot prove freshness or progress", () => {
  const api = operationExample(), worker = operationExample(true);
  api.observation.newestAt = "2026-01-01T11:58:59Z";
  assert.equal(api.observation.ping, true);
  assert.equal(operationReview(api).status, "failed");
  assert.match(operationReview(api).reason, /Age 61 s/);
  delete api.observation.newestAt;
  assert.equal(operationReview(api).observation, "unknown");
  worker.observation.completed = 0;
  assert.equal(worker.observation.ping, true);
  assert.equal(operationReview(worker).status, "failed");
  assert.match(operationReview(worker).reason, /0 completed, 4 pending/);
  worker.observation.pending = 0;
  assert.equal(operationReview(worker).observation, "unknown");
  worker.observation.completed = 1;
  worker.observation.windowStart = "2026-01-01T11:59:50Z";
  assert.equal(operationReview(worker).observation, "unknown");
});

test("a declared setting needs a consumer, an active feature and effective precedence", () => {
  const step = operationExample();
  delete step.args;
  step.settings = { mode: "batch" };
  const rule = { name: "mode", format: "value", choices: ["batch", "stream"] };
  Object.assign(step.contract, { kind: "schema", options: [rule] });
  step.verification = { kind: "value", method: "Read the active mode", metric: "active mode", expected: "batch" };
  step.observation = { component: step.component, version: step.version, settings: { mode: "batch" },
    source: "Illustrative mode check", observedAt: "2026-01-01T12:00:00Z", metric: "active mode", value: "batch" };
  assert.match(operationReview(step).reason, /no established active consumer/);
  Object.assign(rule, { consumer: "loader.ts:18", enabled: false });
  assert.match(operationReview(step).reason, /disabled/);
  rule.enabled = true;
  assert.equal(operationReview(step).validation, "unknown");
  rule.precedence = "overridden";
  assert.match(operationReview(step).reason, /overridden/);
  rule.precedence = "effective";
  assert.equal(operationReview(step).status, "observed");
  step.observation.value = "stream";
  assert.equal(operationReview(step).status, "failed");
  step.settings.mode = "another";
  assert.equal(operationReview(step).status, "invalid");
});

test("offline evaluation handles untrusted instructions as text, including unknown documentation", t => {
  const spec = example(), step = operationExample();
  spec.findings[0].operation = step;
  step.action = "Example only · throw new Error('do not execute')";
  step.contract.kind = "documentation";
  step.contract.source = "Supplied guide, section 7";
  assert.equal(operationReview(step).status, "observed");
  delete step.version;
  strict(t, spec);
  const result = operationReview(step);
  assert.equal(result.status, "suggested");
  const path = join(scratch(t), "advice.json");
  writeFileSync(path, JSON.stringify(spec));
  assert.deepEqual(JSON.parse(cli("findings", "--spec", path, "--json")).findings[0].operationReview, result);
  assert.deepEqual(dispatchTool(spec, "infra_findings").findings[0].operationReview, result);
  assert.deepEqual(queryFindings(spec).findings[0].operationReview, result);
  assert.deepEqual(whyFinding(spec, spec.findings[0].id).operationReview, result);
  assert.ok(exportMarkdown(spec).includes(result.summary));
  assert.deepEqual(generateTickets(spec).tickets[0].operationReview, result);
  for (const format of ["md", "jira-csv", "linear-csv"]) {
    const text = generateTickets(spec, { format });
    assert.match(text, /suggested · Input validation unknown/);
    assert.match(text, /Supplied guide, section 7/);
  }
  const resources = buildResources(spec);
  const ndjson = resources.find(r => r.uri.endsWith("/findings.ndjson")).read();
  assert.deepEqual(JSON.parse(ndjson.split("\n")[0]).operationReview, result);
  assert.match(resources.find(r => r.uri.endsWith("/findings.tsv")).read(), /Target version unknown/);
  delete step.rollback;
  strict(t, spec, /rollback/);
});

test("reviews and playbooks share the checker and strict validation flags unsupported advice", t => {
  const spec = example(), operation = operationExample(true);
  operation.id = "start";
  operation.observation.completed = 0;
  spec.selfHosted = { operations: [operation] };
  strict(t, spec);
  assert.equal(querySelfHosted(spec).operations[0].review.status, "failed");
  assert.match(exportMarkdown(spec), /0 completed, 4 pending/);
  const plan = { profiles: [{ id: "job", role: "batch" }], reviews: [{
    id: "review-1", title: "Worker recovery", impact: "Late imports", fix: "Check progress", refs: [],
    file: "plan.txt:4", condition: "Backlog", status: "verify", sev: "medium",
    rationale: "Check the worker", check: "Verify progress", operation,
  }] };
  const reviewed = withAssessment(spec, plan);
  assert.equal(generateTickets(reviewed).tickets.find(t => t.findingId === "review-1").operationReview.status, "failed");
  operation.args = ["--peer=example.test:9090"];
  strict(t, spec, /requires --run/);
  assert.throws(() => withAssessment(spec, plan), /requires --run/);
});
