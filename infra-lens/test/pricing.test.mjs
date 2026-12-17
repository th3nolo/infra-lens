import test from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { classifySlaTier, dispatchTool, estimateCost, exportMarkdown, normalizeCapacityModel, simulateCapacity } from "../src/engine.mjs";
import { availabilityFor, costHeadline, pricingErrors } from "../src/pricing.mjs";
import { cli, example, examplePath, strict } from "./assessment-helpers.mjs";

test("only the selected scenario and its overrides can determine the monthly headline", () => {
  const spec = example();
  spec.project.costSummary = "All scenarios cost USD 1";
  for (const [scenario, amount] of [["starter", 137], ["pilot", 231], ["growth", 500]]) {
    const cost = estimateCost(spec, { scenario });
    assert.equal(cost.totalMonthlyUsd, amount);
    assert.equal(cost.lineItems.reduce((n, l) => n + l.monthlyUsd, 0), amount);
    assert.ok(cost.lineItems.every(l => l.terms.every(row => row.quantity != null && row.unitPriceUsd != null)));
    assert.equal(dispatchTool(spec, "infra_cost", { scenario }).totalMonthlyUsd, amount);
    const md = exportMarkdown(spec, { cost: { scenario } });
    assert.ok(md.includes(costHeadline(cost)));
    assert.ok(md.includes("Legacy cost context · All scenarios cost USD 1"));
    assert.equal(JSON.parse(cli("cost", "--spec", examplePath, "--scenario", scenario)).totalMonthlyUsd, amount);
  }
  const changed = estimateCost(spec, { scenario: "pilot", apiInstances: 3 });
  assert.equal(changed.adjusted, true);
  assert.equal(changed.totalMonthlyUsd, 269);
  assert.ok(cli("export-md", "--spec", examplePath, "--scenario", "pilot", "--api-instances", "3").includes(costHeadline(changed)));
  assert.equal(estimateCost(spec, { scenario: "pilot" }).totalMonthlyUsd, 231);
});

test("formula estimates expose billable units, rounded terms and conditionals", () => {
  const spec = { costModel: {
    mode: "formula", scenarios: [{ id: "a", users: 11 }, { id: "b", users: 4 }],
    dimensions: [{ id: "users", type: "number", default: 0 }, { id: "enabled", type: "toggle", default: false }],
    lineItems: [
      { id: "seats", label: "{users} seats", terms: [{ dimension: "users", freeUnits: 2, ratePerUnitUsd: 1.5 }] },
      { id: "disabled", when: { dimension: "enabled", truthy: true }, baseUsd: null },
    ],
  } };
  const result = estimateCost(spec);
  assert.equal(result.totalMonthlyUsd, 14);
  assert.equal(result.lineItems[0].terms[0].quantity, 9);
  assert.equal(estimateCost(spec, { scenario: "b" }).totalMonthlyUsd, 3);
  assert.equal(estimateCost(spec, { scenario: "b", users: 2 }).totalMonthlyUsd, 0);
  assert.equal(estimateCost(spec, { enabled: true }).status, "INCOMPLETE");
  delete spec.costModel.lineItems[0].terms[0].ratePerUnitUsd;
  const unknown = estimateCost(spec);
  assert.equal(unknown.totalMonthlyUsd, null);
  assert.equal(unknown.lineItems[0].monthlyUsd, null);
  assert.match(exportMarkdown(spec), /Incomplete estimate/);
  assert.deepEqual(pricingErrors(spec, estimateCost).length, 2);
});

test("a missing managed rate leaves the partial result visibly incomplete", t => {
  const spec = example();
  delete spec.costModel.queueHaMonthlyUsd;
  assert.equal(estimateCost(spec).status, "ESTIMATE");
  const cost = estimateCost(spec, { scenario: "growth" });
  assert.equal(cost.totalMonthlyUsd, null);
  assert.equal(cost.knownSubtotalUsd, 428);
  assert.equal(cost.unitCostUsd, null);
  assert.match(cost.missing.join(), /queue/);
  strict(t, spec, /Incomplete estimate for growth/);
  assert.equal(estimateCost({ project: { costSummary: "$100" } }).status, "NOT_ASSESSED");
});

test("scoped amounts and ranges must agree with the stated units, scenario and rounding", t => {
  const spec = example();
  const ref = { scenario: "pilot", currency: "USD", period: "month", rounding: "nearest-dollar-per-line" };
  spec.costModel.estimates = [{ ...ref, min: 225, max: 235 }, { ...ref, scenario: "growth", total: 500 }];
  strict(t, spec);
  for (const bad of [{ currency: "EUR" }, { scenario: "missing" }, { scenario: "starter" }, { period: "year" },
    { rounding: "floor" }, { max: 230 }, { min: 235 }, { min: 220.001 }, { total: 231 }]) {
    spec.costModel.estimates = [{ ...ref, min: 225, max: 235, ...bad }];
    assert.match(pricingErrors(spec, estimateCost).join(), /Cost claim/);
  }
  strict(t, spec, /Cost claim/);
});

test("redundancy, negated text and missing terms never grant a provider SLA", () => {
  for (const [tier, expected] of [
    [{ ha: true, hasSla: false }, "none"], [{ ha: true, sla: "No SLA" }, "none"],
    [{ sla: "No HA" }, "unknown"], [{ ha: true }, "unknown"], [{ slaTier: "none", ha: true }, "none"],
    [{ sla: "No multi-AZ" }, "unknown"], [{ sla: "best effort" }, "none"], [{}, "unknown"],
    [{ sla: "Regional HA" }, "unknown"], [{ hasSla: true }, "unknown"],
    [{ agreement: { tier: "zonal", component: "DB", source: "terms v3" } }, "zonal"],
    [{ agreement: { tier: "regional", component: "DB", source: "terms v3" } }, "regional"],
  ]) assert.equal(classifySlaTier(tier), expected, JSON.stringify(tier));
  assert.deepEqual(normalizeCapacityModel(example()).tiers.map(t => t.slaTier), ["none", "zonal", "regional"]);
});

test("cost filters skip unknown terms, preserve component scope and flag contradictory statements", t => {
  const spec = example();
  const terms = { tier: "regional", component: "Orders DB", source: "Agreement 2025-01 §3" };
  spec.capacityModel.tiers[0] = { id: "small", label: "Two worker replicas", ha: true, maxCapacity: 50, computeUsd: 24 };
  Object.assign(spec.capacityModel.tiers[2], {
    agreement: terms, serviceObjective: "99.5%", measuredAvailability: { value: "99.4%", window: "Q2", source: "run 7" },
  });
  assert.equal(estimateCost(spec).slaTier, "unknown");
  assert.throws(() => estimateCost(spec, { sla: false }), /No matching tier/);
  assert.equal(estimateCost(spec, { sla: true }).tier, "standard");
  assert.throws(() => estimateCost(spec, { tier: "small", sla: true }), /No matching tier/);
  const cost = estimateCost(spec, { scenario: "growth" });
  assert.deepEqual(cost.availability.provider, terms);
  assert.deepEqual(simulateCapacity(spec, { tier: "ha" }).availability, cost.availability);
  assert.match(exportMarkdown(spec, { cost: { scenario: "growth" } }), /Orders DB · Regional SLA · Agreement 2025-01 §3.*99.5%.*99.4%/);
  spec.capacityModel.tiers[2].hasSla = false;
  assert.equal(availabilityFor(spec.capacityModel.tiers[2]).conflict, true);
  assert.equal(estimateCost(spec, { scenario: "growth" }).slaTier, "none");
  strict(t, spec, /contradictory SLA/);
});

test("shared instance controls require a fixed connection pool and managed billing", () => {
  const spec = example();
  spec.capacityModel.kind = "serverless-concurrency";
  assert.match(pricingErrors(spec, estimateCost).join(), /linkInstanceCounts/);
  delete spec.costModel.linkInstanceCounts;
  assert.deepEqual(pricingErrors(spec, estimateCost), []);
});

test("invalid controls and explicit unknowns cannot revert to the preset price", t => {
  const spec = example();
  for (const values of [
    { apiInstances: null }, { workerInstances: -1 }, { apiInstances: 1.5 }, { unitCount: null },
    { wafEnabled: "unknown" }, { queueMode: "unrecognized" }, { stagingMode: "sometimes" },
    { storageGb: null }, { apiInstances: 0, concurrentStreams: 10 },
  ]) {
    const result = estimateCost(spec, values);
    assert.equal(result.status, "INCOMPLETE", JSON.stringify(values));
    assert.equal(result.totalMonthlyUsd, null);
    assert.equal(result.unitCostUsd, null);
    assert.ok(result.missing.length);
  }
  const workerOnly = estimateCost(spec, { apiInstances: 0 });
  assert.equal(workerOnly.totalMonthlyUsd, 99);
  assert.equal(workerOnly.streamsPerInst, null);
  assert.equal(workerOnly.recommendedConcurrency, null);
  spec.costModel.scenarios[0].queueMode = "other";
  strict(t, spec, /Incomplete estimate for starter/);
  const invalid = spawnSync(process.execPath, ["infra-lens/bin/infra-lens.mjs", "cost", "--spec", examplePath,
    "--api-instances", "unpriced"], { encoding: "utf8", windowsHide: true });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /numeric price input/);
});

test("aliases override the selected preset and an incomplete agreement stays unknown", () => {
  const spec = example();
  const options = { scenario: "growth" };
  assert.deepEqual(estimateCost(spec, { ...options, inst: 4, staging: false, gcsFrontend: false }),
    estimateCost(spec, { ...options, apiInstances: 4, stagingMode: "off", cdnFrontend: false }));
  spec.capacityModel.tiers[1].agreement = { tier: "zonal", component: "DB" };
  assert.equal(estimateCost(spec, { scenario: "pilot" }).slaTier, "unknown");
  assert.equal(estimateCost(spec, { scenario: "pilot", sla: true }).tier, "ha");
  assert.match(pricingErrors(spec, estimateCost).join(), /component and source/);
});
