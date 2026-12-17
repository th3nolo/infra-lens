import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";

const report = JSON.parse(readFileSync(new URL("../../docs/benchmarks/real-repository-baseline.json", import.meta.url), "utf8"));
const hash = /^[a-f0-9]{40}$/;

test("public scans have consistent counts and private sources cannot look passed", () => {
  assert.match(report.scannerRevision, hash);
  const seen = new Set();
  for (const row of report.targets) {
    assert.ok(!seen.has(row.repository));
    seen.add(row.repository);
    if (row.default === "unavailable") {
      assert.equal(row.revision, null);
      assert.deepEqual(row.evidence, {});
      assert.deepEqual([row.entries, row.analyzed, row.skipped], [null, null, null]);
    } else {
      assert.equal(row.default, "not_run");
      assert.match(row.revision, hash);
      for (const n of [row.entries, row.analyzed, row.skipped]) assert.ok(Number.isSafeInteger(n) && n >= 0);
      assert.equal(row.entries, row.analyzed + row.skipped);
      assert.deepEqual(row.evidence.scan, ["verified", 67]);
    }
    for (const [feature, [status, issue]] of Object.entries(row.evidence)) {
      assert.ok(report.features.includes(feature));
      assert.ok(report.states.includes(status));
      assert.ok(Number.isSafeInteger(issue) && issue > 0);
    }
  }
  assert.equal(report.targets.filter(row => row.default === "not_run").length, 50);
  assert.equal(report.targets.filter(row => row.default === "unavailable").length, 2);
});
