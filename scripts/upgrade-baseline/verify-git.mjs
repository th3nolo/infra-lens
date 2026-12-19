// Optional, separate from replay. Check the fixture against trusted local bare
// Git stores. Never materialize a worktree, follow submodules or fill missing blobs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { oid, proposed, unique } from "./baseline.mjs";
import { compare } from "./retrospective.mjs";

const [file, held, root, ...extra] = process.argv.slice(2);
assert(root && !extra.length, "Usage: verify-git.mjs INPUT HELD_OUT_DIRECTORY CACHE");
const read = path => JSON.parse(readFileSync(path, "utf8"));
const input = read(file);
const history = read(join(held, "receipts.json"));
compare(proposed(input), read(join(held, "key.json")), history);

function git(repo, ...args) {
  assert.match(repo, /^[\w-][\w.-]*\/[\w-][\w.-]*$/);
  return execFileSync("git", ["--no-replace-objects", "--literal-pathspecs",
    "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
    "--git-dir=" + resolve(root, repo + ".git"), ...args], {
    env: {PATH: process.env.PATH, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "",
      GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0", GIT_ATTR_NOSYSTEM: "1"},
    timeout: 30000, maxBuffer: 16 << 20, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
}
const iso = seconds => new Date(Number(seconds) * 1000).toISOString().replace(".000Z", "Z");
const stats = {snapshots: 0, tags: 0, receipts: 0, selectedChanges: 0, totalChanges: 0, sites: 0};
function verifyFile(repo, commit, path, {blob, lines}) {
  oid(commit);
  oid(blob);
  assert(path && !path.split("/").some(c => ["", ".", ".."].includes(c)));
  assert.equal(git(repo, "rev-parse", "--verify", commit + ":" + path).trim(), blob, repo + " " + path);
  const text = git(repo, "cat-file", "blob", blob);
  const digest = createHash("sha1").update("blob " + Buffer.byteLength(text) + "\0").update(text).digest("hex");
  assert.equal(digest, blob);
  const rows = text.split(/\r?\n/);
  for (const [line, excerpt] of lines) {
    assert.equal(rows[line - 1], excerpt, repo + " " + path + ":" + line);
    stats.sites++;
  }
}
const branches = unique([...input.inventory, ...history.supplemental], s => s.repo + "@" + s.branch);
for (const s of branches.values()) {
  const {repo, commit} = s;
  assert.equal(iso(git(repo, "show", "-s", "--format=%ct", commit)), s.committedAt);
  for (const f of s.files) verifyFile(repo, commit, f.path, f);
  for (const t of s.tags) {
    const raw = git(repo, "cat-file", "tag", t.object);
    assert.equal(/^tag (.*)$/m.exec(raw)?.[1], t.tag);
    assert.equal(/^object (.*)$/m.exec(raw)?.[1], t.commit);
    assert.equal(iso(/^tagger .* (\d+) [+-]\d{4}$/m.exec(raw)[1]), t.taggedAt);
    git(repo, "merge-base", "--is-ancestor", t.commit, commit);
    stats.tags++;
  }
  stats.snapshots++;
}
const checked = new Set();
for (const r of history.receipts) {
  const {repo, branch, base, merge, head, refTip} = r;
  oid(refTip);
  const id = repo + "@" + branch;
  assert.equal(branches.get(id)?.commit, r.cut);
  const chain = git(repo, "rev-list", "--first-parent", "--timestamp", refTip).trim().split("\n")
    .map(row => row.split(" "));
  const i = chain.findIndex(([stamp]) => iso(stamp) <= input.asOf);
  assert(i > 0 && chain[i][1] === r.cut, "incorrect cutoff " + id);
  assert.equal(chain[i - 1][1], r.nextCommit);
  assert.equal(iso(chain[i - 1][0]), r.nextAt);
  assert(chain.slice(0, i).some(([, sha]) => sha === merge), "merge outside branch " + id);
  assert.equal(git(repo, "show", "-s", "--format=%P", merge).trim(), r.parents.join(" "));
  assert.equal(iso(git(repo, "show", "-s", "--format=%ct", merge)), r.committedAt);
  const changed = new Set(git(repo, "diff-tree", "-r", "--no-commit-id", "--no-renames",
    "--name-only", "-z", base, merge).split("\0").filter(Boolean));
  assert.equal(changed.size, r.changedFiles);
  for (const c of r.changes) {
    assert(changed.has(c.path));
    verifyFile(repo, base, c.path, c.before);
    verifyFile(repo, merge, c.path, c.after);
    // This also checks the selected file at the separate PR head for a squash.
    verifyFile(repo, head, c.path, c.after);
    stats.selectedChanges++;
  }
  for (const f of r.unchanged ?? []) {
    assert(!changed.has(f.path));
    for (const commit of [base, merge]) verifyFile(repo, commit, f.path, f);
  }
  stats.totalChanges += changed.size;
  stats.receipts++;
  checked.add(id);
}
assert.equal(checked.size, branches.size);
console.log(JSON.stringify(stats));
