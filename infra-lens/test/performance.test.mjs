import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { dispatchTool, exportMarkdown, queryScaling, simulateCapacity } from "../src/engine.mjs";
import { buildResources } from "../src/mcp-server.mjs";
import { cli, example, performanceExample, scratch, strict } from "./assessment-helpers.mjs";

test("legacy goals and thresholds stay planned even when the simulator reports headroom", () => {
  const spec = example();
  const { capacityTests } = queryScaling(spec);
  assert.ok(capacityTests.length);
  assert.ok(capacityTests.every(ct => ct.status === "planned"));
  assert.match(exportMarkdown(spec), /\*\*planned\*\* · CT-2 .*5xx/);
  assert.equal(simulateCapacity(spec).basis, "model");
  assert.equal(spec.scaling.capacityTests[0].status, undefined);
  spec.scaling.capacityTests = [{ id: "bare", name: "Restore", threshold: "20 minutes" }];
  assert.equal(queryScaling(spec).capacityTests[0].status, "planned");
});

for (const [index, kind, bad] of [[0, "request", 150], [1, "batch", 98]]) {
  test(kind + " results require complete observations against a compatible target and selection", () => {
    const spec = performanceExample();
    const [plan] = spec.scaling.capacityTests.slice(index);
    const original = { ...plan.run };
    function status(change, options = {}) {
      plan.run = change === null ? null : { ...original, ...change };
      return queryScaling(spec, options).capacityTests[index].status;
    }
    assert.equal(status(null), "planned");
    assert.equal(status({}), "pass");
    assert.equal(status({ value: bad }), "fail");
    for (const change of [
      { samples: 0 }, { samples: 1.5 }, { value: "0" }, { evidence: " " }, { start: original.end },
      { start: "2026-01-01T12:00:00" }, { end: "2026-02-30T00:00:00Z" }, { unit: "" }, { tier: "" },
      { metric: undefined }, { statistic: undefined, denominator: undefined }, { environment: "" }, { workload: "" },
    ]) assert.equal(status(change), "incomplete", JSON.stringify(change));
    if (kind === "request") assert.equal(status({ samples: 200 }), "incomplete");
    else assert.equal(status({ value: 101 }), "incomplete");
    for (const key of ["workload", "tier", "environment", "unit", "metric", kind === "request" ? "statistic" : "denominator"]) {
      assert.equal(status({ [key]: "unrelated" }), "mismatch", key);
    }
    assert.equal(status({}, { tier: "standard" }), "mismatch");
    assert.equal(status({}, { env: "production" }), "mismatch");
    assert.equal(status({}), "pass");
  });
}

test("capped estimates keep configured and effective values distinct and reject unsupported precision", t => {
  const spec = performanceExample();
  strict(t, spec);
  const { estimates } = queryScaling(spec);
  assert.deepEqual(estimates.map(e => [e.kind, e.effective]), [["model", 256], ["assumption", 100]]);
  assert.match(exportMarkdown(spec), /configured 1024, cap 256, effective 256 MiB/);
  assert.doesNotMatch(exportMarkdown(spec), /1280 MiB/);
  spec.scaling.estimates[0].effective = 1280;
  strict(t, spec, /effective bound/);
  assert.equal(queryScaling(spec).estimates[0].effective, null);
  delete spec.scaling.estimates[0].effective;
  const traffic = spec.scaling.estimates[1];
  traffic.value = 100.51;
  traffic.resolution = 0.1;
  strict(t, spec, /unsupported precision/);
  traffic.value = 100.5;
  strict(t, spec);
  delete traffic.source;
  strict(t, spec, /source or derivation/);
});

test("invalid targets and asserted status are rejected, incomplete measurements are transparent", t => {
  const spec = performanceExample();
  const plan = spec.scaling.capacityTests[0];
  delete plan.run.evidence;
  strict(t, spec);
  assert.match(exportMarkdown(spec), /incomplete.*evidence/);
  plan.status = "pass";
  assert.equal(queryScaling(spec).capacityTests[0].status, "incomplete");
  strict(t, spec, /status is derived/);
  delete plan.status;
  plan.target.tier = "unavailable";
  strict(t, spec, /unknown target tier/);
  plan.target.tier = "small";
  plan.target.operator = "approximately";
  strict(t, spec, /comparison operator/);
});

test("CLI, MCP tool, resource and Markdown use the same selected scope", t => {
  const spec = performanceExample();
  const path = join(scratch(t), "performance.json");
  writeFileSync(path, JSON.stringify(spec));
  const res = buildResources(spec).find(r => r.uri.endsWith("/scaling-and-capacity.json"));
  assert.deepEqual(JSON.parse(res.read()), queryScaling(spec));
  for (const tier of ["small", "standard"]) {
    const decision = queryScaling(spec, { tier });
    const args = ["--spec", path, "--tier", tier];
    assert.deepEqual(JSON.parse(cli("scale", ...args)), decision);
    assert.deepEqual(dispatchTool(spec, "infra_scale", { tier }), decision);
    const report = cli("export-md", ...args);
    for (const row of decision.capacityTests) {
      assert.ok(report.includes("**" + row.status + "** · " + row.id + " · " + row.name + " · " + row.summary));
    }
  }
  assert.equal(JSON.parse(cli("scale", "--spec", path, "--env", "prod")).capacityTests[0].status, "mismatch");
});

test("the default priced tier scopes results even when the capacity baseline differs", () => {
  const spec = performanceExample();
  spec.costModel.scenarios.shift();
  const scaling = queryScaling(spec);
  assert.equal(scaling.selected.tier, "standard");
  assert.equal(scaling.capacityTests[0].status, "mismatch");
  assert.match(exportMarkdown(spec), /mismatch.*selected tier standard/);
  assert.equal(queryScaling(spec, { tier: "small" }).capacityTests[0].status, "pass");
  delete spec.costModel;
  assert.equal(queryScaling(spec).selected.tier, "small");
});

test("fractional CPU ceilings remain fractional after the reserve", () => {
  const spec = { capacityModel: { kind: "k8s-replicas", adminReserve: 0.25,
    tiers: [{ id: "small", maxCapacity: 0.75 }], current: { tier: "small" } } };
  assert.equal(simulateCapacity(spec).effectiveLimit, 0.5);
});
