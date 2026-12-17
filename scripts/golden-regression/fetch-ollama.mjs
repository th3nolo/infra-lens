import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fetchReviewedStore, retryGit } from "./git-fixtures.mjs";
import { offline, verifyRepo } from "./sources.mjs";
import { source, target } from "./ollama-witness.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/fetch-ollama.mjs NEW_INPUT_DIRECTORY");
const root = resolve(process.argv[2]);
mkdirSync(root);
const ollama = join(root, "ollama");
const upstream = join(root, "llama-cpp");
mkdirSync(ollama);
mkdirSync(upstream);
await fetchReviewedStore(ollama, source.repo, source.revision, source.blobs);
const run = (...args) => execFileSync("git", ["-C", upstream, ...args], {
  env: { ...offline, GIT_ALLOW_PROTOCOL: "https" }, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000,
});
run("init", "--quiet", "--bare", "--template=");
const tag = "refs/tags/" + target.version;
await retryGit(() => run("-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--no-tags", "--no-recurse-submodules",
  "--no-auto-maintenance", "--filter=blob:none", "--depth=1", "https://github.com/" + target.repo + ".git", tag + ":" + tag));
verifyRepo(upstream, target);
