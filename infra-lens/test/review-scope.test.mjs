import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estimateCost, exportMarkdown, simulateCapacity } from "../src/engine.mjs";
import { reviewErrors } from "../src/review-validation.mjs";
import { example, strict } from "./assessment-helpers.mjs";

const fixture = name => JSON.parse(readFileSync(new URL("../examples/" + name + "-review.json", import.meta.url), "utf8"));

test("full and focused Acme reviews pass without quotas", t => {
  const spec = example();
  strict(t, spec);
  spec.scaling.stages.length = 1;
  spec.scaling.capacityTests.length = 1;
  spec.multicloud.providers.length = 1;
  strict(t, spec);
  assert.equal(reviewErrors(spec).length, 0);
  assert.match(exportMarkdown(spec), /Scaling stages/);
});

test("a library review can record an assessed zero and a reason for omitted topology", t => {
  const spec = fixture("library");
  strict(t, spec);
  assert.equal(estimateCost(spec).status, "NOT_ASSESSED");
  assert.equal(simulateCapacity(spec).status, "NOT_ASSESSED");
  const md = exportMarkdown(spec);
  assert.match(md, /Deployment topology · Inapplicable · The consuming application/);
  assert.match(md, /No findings in the reviewed scope/);
  assert.match(md, /Cost estimate · Not assessed/);
  assert.doesNotMatch(md, /Standard Tier|Zonal SLA|USD 0/);
  delete spec.reviewScope.sections.findings.evidence;
  strict(t, spec, /findings needs content and supporting evidence/);
  assert.ok(reviewErrors({ ...spec, findings: undefined }).length);
});

test("one provider and one restore drill are sufficient unless a comparison is requested", t => {
  const spec = fixture("batch");
  strict(t, spec);
  assert.match(exportMarkdown(spec), /No findings assessment supplied/);
  spec.reviewScope.compareProviders = true;
  strict(t, spec, /requires two distinct providers/);
  spec.multicloud.providers.push({ ...spec.multicloud.providers[0] });
  assert.match(reviewErrors(spec).join(), /distinct id/);
  spec.multicloud.providers[1] = { id: "also", name: "Second platform", compute: "Queue worker" };
  strict(t, spec);
});

test("reject malformed populated sections, invalid references and an inconsistent model", t => {
  const spec = example();
  for (const [change, pattern] of [
    [{ scaling: { stages: [{}] } }, /scaling.stages/],
    [{ scaling: { unsupported: true } }, /no recognized assessment/],
    [{ capacityModel: { ...spec.capacityModel, current: { apiPool: "many" } } }, /current.apiPool/],
    [{ iamAndNetwork: { ilbVerdict: { neededNow: true, summary: "test", reasons: {} } } }, /reasons must be an array/],
    [{ multicloud: { providers: {} } }, /providers must be an array/],
    [{ iamAndNetwork: { serviceAccounts: [{ name: "worker" }] } }, /serviceAccounts/],
    [{ selfHosted: { notApplicable: true } }, /notApplicable requires a reason/],
    [{ compliance: { gdprScorecard: [{ area: "data" }] } }, /missing evidence/],
    [{ capacityModel: { tiers: [{ id: "tiny", maxCapacity: 4 }], adminReserve: 5 } }, /adminReserve/],
  ]) assert.match(reviewErrors({ ...spec, ...change }).join(), pattern);
  strict(t, { ...spec, scaling: { capacityTests: [{}] } }, /capacityTests/);
  strict(t, { ...spec, defaultNode: "missing" }, /defaultNode/);
  strict(t, { ...spec, findings: {} }, /must be an array/);
  const lib = fixture("library");
  lib.reviewScope.sections.topology.reason = "";
  strict(t, lib, /omission reason/);
});
