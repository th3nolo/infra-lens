import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL(file, import.meta.url));
const inventory = read("./real-repository-baseline.json");
const historical = JSON.parse(inventory);
const overlay = JSON.parse(read("./verified-coverage-17da54d.json"));
const oid = /^[0-9a-f]{40}$/;

assert.equal(overlay.schemaVersion, 1);
assert.equal(createHash("sha256").update(inventory).digest("hex"), overlay.baselineSha256,
  "The overlay must not silently attach to a different inventory");
assert.equal(new Set(historical.features).size, historical.features.length, "Repeated capability");
assert.ok(historical.states.includes("not_run") && historical.states.includes("unavailable") &&
  historical.states.includes("verified"));
const rows = new Map();
for (const {repository, revision, default: formerState} of historical.targets) {
  assert.ok(!rows.has(repository), "Duplicate corpus target: " + repository);
  const unavailable = formerState === "unavailable";
  assert.ok(unavailable ? revision === null : typeof revision === "string" && oid.test(revision),
    "Accessible target must have a pinned revision");
  rows.set(repository, {repository, revision, capabilities: Object.fromEntries(
    historical.features.map(feature => [feature, {state: unavailable ? "unavailable" : "not_run"}]))});
}
const receiptIds = new Set(Object.keys(overlay.receipts));
for (const receipt of Object.values(overlay.receipts)) {
  assert.ok(oid.test(receipt.scannerRevision), "Receipt scanner revision must be pinned");
  assert.match(receipt.verification, /^https:\/\/github\.com\/th3nolo\/infra-lens\/(actions\/runs|pull)\/\d+$/);
  assert.ok(typeof receipt.replay === "string" && /^(docs|scripts)\/[0-9a-zA-Z._/-]+$/.test(receipt.replay) &&
    !receipt.replay.split("/").some(segment => ["", ".", ".."].includes(segment)), "Receipt must name a repository replay");
  assert.ok(read("../../" + receipt.replay).length > 0, "Receipt replay is missing");
}
for (const {repository, revision, receipt, scope, features} of overlay.observations) {
  const row = rows.get(repository);
  assert.ok(row && oid.test(revision) && row.revision === revision, "Unknown, unavailable or wrong revision: " + repository);
  assert.ok(receiptIds.has(receipt) && typeof scope === "string" && scope.trim(), "Missing provenance or scope");
  assert.ok(Array.isArray(features) && features.length > 0, "Empty observation");
  for (const feature of features) {
    assert.ok(Object.hasOwn(row.capabilities, feature), "Unknown capability: " + feature);
    assert.equal(row.capabilities[feature].state, "not_run", "Duplicate observation: " + repository + " / " + feature);
    row.capabilities[feature] = {state: "verified", receipt, scope};
  }
}
const targets = [...rows.values()];
const counts = Object.fromEntries(historical.states.map(state => [state, 0]));
for (const target of targets) for (const cell of Object.values(target.capabilities)) counts[cell.state] += 1;
assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), targets.length * historical.features.length);
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--json"),
  "Usage: node docs/benchmarks/project-verified-coverage.mjs [--json]");
console.log(process.argv[2] === "--json"
  ? JSON.stringify({schemaVersion: 1, receipts: overlay.receipts, counts, targets}, null, 2)
  : `Verified coverage: ${targets.length} corpus entries × ${historical.features.length} features; ${counts.verified} scoped verified, ${counts.not_run} not run in this overlay, ${counts.unavailable} unavailable.`);
