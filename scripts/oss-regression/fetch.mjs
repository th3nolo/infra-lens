import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { cache, corpus, git, verifyTree } from "./sources.mjs";

mkdirSync(dirname(cache), { recursive: true });
assert.equal(realpathSync(dirname(cache)), dirname(cache), "Unexpected cache parent");
if (!existsSync(cache)) {
  git(["init", "--quiet", "--bare", "--template=", cache]);
}
assert.equal(realpathSync(cache), cache, "Unexpected cache location");
assert.equal(git(["rev-parse", "--is-bare-repository"]).trim(), "true");

for (const project of corpus) {
  const { repo, sha } = project;
  const ref = "refs/fixtures/" + sha;
  if (!git(["for-each-ref", "--format=%(objectname)", ref]).trim()) {
    for (let attempt = 1; ; attempt++) {
      try {
        git(["-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--depth=1", "--no-tags",
          "--no-recurse-submodules", "--no-auto-maintenance", "https://github.com/" + repo + ".git", sha + ":" + ref]);
        break;
      } catch (error) {
        if (attempt === 3) throw error;
        console.warn("Retrying " + repo);
        await delay(1000 * attempt);
      }
    }
  }
  verifyTree(project);
  console.log(repo, sha, "verified");
}
