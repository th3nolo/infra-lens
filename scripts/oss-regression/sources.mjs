import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCitation } from "../../infra-lens/src/evidence-integrity.mjs";

export const corpus = JSON.parse(readFileSync(new URL("./corpus.json", import.meta.url), "utf8"));
export const cache = fileURLToPath(new URL("../../.infra-lens/oss-objects", import.meta.url));
for (const { repo, sha, tree } of corpus) {
  assert.match(repo, /^[\w.-]+\/[\w.-]+$/);
  for (const id of [sha, tree]) assert.match(id, /^[a-f0-9]{40}$/);
}

export function git(args, options = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync("git", ["--git-dir=" + cache, "--no-replace-objects", ...args], {
    encoding: "utf8", windowsHide: true, timeout: 120_000, maxBuffer: 192 * 1024 * 1024,
    env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" }, ...options,
  });
}

export function verifyTree({ repo, sha, tree }) {
  assert.equal(git(["rev-parse", "--verify", sha + "^{tree}"]).trim(), tree, repo + " tree mismatch");
}

// Read raw blobs, bypassing checkout filters, line-ending conversion and submodules.
// Recreate only regular files in a fresh directory outside the Infra Lens checkout.
export function materialize(project, root) {
  verifyTree(project);
  const files = [];
  for (const row of git(["ls-tree", "-rz", project.tree]).split("\0")) {
    if (!row) continue;
    const [, mode, oid, file] = /^(\d+) \w+ ([a-f0-9]{40})\t(.+)$/.exec(row);
    if (mode === "120000" || mode === "160000") continue;
    assert.match(mode, /^100(644|755)$/);
    assert.equal(parseCitation(file)?.file, file, "Unsafe Git path: " + file);
    files.push({ oid, file });
  }
  assert.equal(files.length, project.files, project.repo + " regular files");
  const data = git(["cat-file", "--batch"], {
    input: files.map(({ oid }) => oid + "\n").join(""), encoding: null,
  });
  let start = 0;
  for (const { oid, file } of files) {
    const end = data.indexOf(10, start);
    const [hash, type, size] = data.toString("ascii", start, end).split(" ");
    assert.equal(hash, oid);
    assert.equal(type, "blob");
    const bytes = data.subarray(end + 1, end + 1 + Number(size));
    assert.equal(createHash("sha1").update("blob " + size + "\0").update(bytes).digest("hex"), oid, file);
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes, { flag: "wx" });
    start = end + 2 + bytes.length;
  }
  assert.equal(start, data.length);
}
