import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { acquireSources, repos } from "./browser-sources.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/fetch-browsers.mjs NEW_INPUT_DIRECTORY");
const root = resolve(process.argv[2]);
mkdirSync(root);
for (const repo of repos) {
  const folder = join(root, repo.folder);
  mkdirSync(folder);
  await acquireSources(folder, repo);
}
