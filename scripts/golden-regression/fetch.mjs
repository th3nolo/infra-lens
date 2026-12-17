import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cases, offline, verifyRepo } from "./sources.mjs";
import { fetchReviewedStore, readReviewedBlob, retryGit } from "./git-fixtures.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/fetch.mjs NEW_INPUT_DIRECTORY");
const root = resolve(process.argv[2]);
mkdirSync(root); // Existing inputs aren't overwritten.
const env = { ...offline, GIT_ALLOW_PROTOCOL: "https" };
const run = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], {
  env, stdio: ["ignore", "pipe", "pipe"], timeout: 150_000,
});
for (const row of [...cases.graphs, cases.native]) {
  const store = join(root, ".objects-" + row.id);
  mkdirSync(store);
  await fetchReviewedStore(store, row.repository, row.revision, row.blobs);
  for (const [path, hash] of Object.entries(row.blobs)) {
    const bytes = readReviewedBlob(store, row.revision, path, hash);
    const target = join(root, row.id, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: "wx" });
  }
}
for (const repo of cases.go.repos) {
  const folder = join(root, repo.checkout);
  mkdirSync(folder);
  run(folder, ["init", "--quiet", "--bare", "--template="]);
  run(folder, ["remote", "add", "origin", "https://github.com/" + repo.repo + ".git"]);
  const ref = repo.version ? "refs/tags/" + repo.version : null;
  await retryGit(() => run(folder, ["-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--depth=1", "--no-tags",
    "--no-recurse-submodules", "--no-auto-maintenance", "origin", ref ? ref + ":" + ref : repo.revision]));
  verifyRepo(folder, repo);
}
