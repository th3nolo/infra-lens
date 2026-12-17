import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyRepo } from "./sources.mjs";
import { fetchReviewedStore, readReviewedBlob } from "./git-fixtures.mjs";

const { schemaVersion, repos } = JSON.parse(readFileSync(new URL("./browser-cases.json", import.meta.url), "utf8"));
const baseline = JSON.parse(readFileSync(new URL("../../docs/benchmarks/real-repository-baseline.json", import.meta.url), "utf8"));
const oid = /^[a-f0-9]{40}$/;
const safe = segment => /^[\w.-]+$/.test(segment) && ![".", "..", ".git"].includes(segment.toLowerCase());
assert.equal(schemaVersion, 1);
assert.deepEqual(repos.map(row => row.folder), ["chromium-pinned", "v8-pinned", "firefox-pinned"]);
for (const repo of repos) {
  assert.ok(repo.repo.split("/").length === 2 && repo.repo.split("/").every(safe));
  assert.ok(oid.test(repo.revision) && oid.test(repo.tree));
  const row = baseline.targets.find(row => row.repository === repo.repo);
  // V8 is a dependent fixture, not a claim that it is already a full corpus target.
  if (repo.repo !== "v8/v8") assert.equal(repo.revision, row?.revision);
  for (const [file, hash] of Object.entries(repo.blobs)) assert.ok(file.split("/").every(safe) && oid.test(hash));
}

export { repos };

export function verifySources(folder, repo) {
  verifyRepo(folder, repo);
  for (const [file, hash] of Object.entries(repo.blobs)) readReviewedBlob(folder, repo.revision, file, hash);
}

export async function acquireSources(folder, repo) {
  await fetchReviewedStore(folder, repo.repo, repo.revision, repo.blobs, {bare: false});
  verifySources(folder, repo);
  console.log(repo.repo + ": verified " + Object.keys(repo.blobs).length + " regular Git blobs");
}
