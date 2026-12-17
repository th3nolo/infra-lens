import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assertBlob, cases, offline, verifyRepo } from "./sources.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/fetch.mjs NEW_INPUT_DIRECTORY");
const root = resolve(process.argv[2]);
mkdirSync(root); // Existing inputs aren't overwritten.
const env = { ...offline, GIT_ALLOW_PROTOCOL: "https" };
const run = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], {
  env, stdio: ["ignore", "pipe", "pipe"], timeout: 150_000,
});
for (const row of [...cases.graphs, cases.native]) {
  for (const [path, hash] of Object.entries(row.blobs)) {
    const url = "https://raw.githubusercontent.com/" + row.repository + "/" + row.revision + "/" + path;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
    assert.ok(response.ok, url + " returned " + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    assertBlob(bytes, hash, path);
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
  run(folder, ["-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--depth=1", "--no-tags",
    "--no-recurse-submodules", "--no-auto-maintenance", "origin", ref ? ref + ":" + ref : repo.revision]);
  verifyRepo(folder, repo);
}
