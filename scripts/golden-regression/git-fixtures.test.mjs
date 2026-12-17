import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertBlob, offline } from "./sources.mjs";
import { readReviewedBlob, retryGit, reviewedGitBlob } from "./git-fixtures.mjs";

test("reads only the reviewed regular file from the pinned Git tree, not the working tree", t => {
  const repo = mkdtempSync(join(tmpdir(), "golden-git-fixtures-"));
  t.after(() => rmSync(repo, {recursive: true, force: true}));
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], {env: offline, encoding: "utf8"}).trim();
  git("init", "-q", "--template=");
  writeFileSync(join(repo, "file"), "reviewed\n");
  git("add", "file");
  const id = git("rev-parse", ":file");
  git("update-index", "--add", "--cacheinfo", "120000," + id + ",not-regular");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "input");
  const rev = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "file"), "dirty\n");
  assert.equal(readReviewedBlob(repo, rev, "file", id).toString(), "reviewed\n");
  assert.throws(() => reviewedGitBlob(repo, rev, "file", "f".repeat(40)), /Reviewed blob changed/);
  assert.throws(() => reviewedGitBlob(repo, rev, "not-regular", id), /Expected a pinned regular file/);
  assert.throws(() => assertBlob(Buffer.from("tampered\n"), id, "file"), /does not match its reviewed Git blob/);
});

test("only transient Git interruptions retry, with a finite result", async () => {
  const fail = stderr => Object.assign(new Error("git failed"), {stderr});
  const transport = fail("fatal: HTTP 503");
  const calls = [], waits = [];
  const opts = {sleep: async ms => waits.push(ms), notice: () => {}};
  assert.equal(await retryGit(() => { calls.push(1); if (calls.length < 3) throw transport; return "ok"; }, opts), "ok");
  assert.deepEqual(waits, [1000, 2000]);
  await assert.rejects(retryGit(() => { throw transport; }, opts), transport);
  assert.deepEqual(waits, [1000, 2000, 1000, 2000]);
  for (const stderr of ["HTTP 429", "HTTP 403", "fsck: corrupt object; HTTP 503"]) {
    let attempts = 0;
    await assert.rejects(retryGit(() => { attempts++; throw fail(stderr); }, opts), /git failed/);
    assert.equal(attempts, 1);
  }
});
