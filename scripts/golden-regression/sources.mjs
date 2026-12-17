import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const cases = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const baseline = JSON.parse(readFileSync(
  new URL("../../docs/benchmarks/real-repository-baseline.json", import.meta.url), "utf8"
));
const pins = new Map(baseline.targets.map(row => [row.repository, row.revision]));
const oid = /^[a-f0-9]{40}$/;
const segment = /^[A-Za-z0-9_.-]+$/;
const pathSafe = path => path.split("/").every(part =>
  segment.test(part) && ![".", "..", ".git"].includes(part.toLowerCase()));
assert.equal(cases.schemaVersion, 1);
assert.ok(pins.get("Google Piper") === null && pins.get("Microsoft Windows") === null);
for (const row of [...cases.graphs, cases.native, ...cases.go.repos]) {
  const repo = row.repository ?? row.repo;
  assert.ok(pathSafe(repo) && repo.split("/").length === 2 && oid.test(row.revision));
  assert.equal(row.revision, pins.get(repo), repo + " diverged from the historical corpus pin");
  if (row.blobs) {
    assert.ok(segment.test(row.id) && pathSafe(row.id));
    for (const [path, hash] of Object.entries(row.blobs)) assert.ok(pathSafe(path) && oid.test(hash));
  } else {
    assert.ok(segment.test(row.checkout) && pathSafe(row.checkout) && oid.test(row.tree));
    if (row.version) assert.match(row.version, /^v\d+\.\d+\.\d+$/);
  }
}

const neutralEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
export const offline = { ...neutralEnv, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0",
  GIT_ALLOW_PROTOCOL: "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
export function git(root, ...args) {
  return execFileSync("git", ["--no-replace-objects", "-C", root, ...args], {
    env: offline, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
  });
}

export function assertBlob(bytes, hash, label) {
  assert.equal(createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex"), hash,
    label + " does not match its reviewed Git blob");
}

export function verifyRepo(root, entry) {
  assert.equal(git(root, "rev-parse", "--verify", entry.revision + "^{commit}").toString().trim(), entry.revision);
  assert.equal(git(root, "rev-parse", entry.revision + "^{tree}").toString().trim(), entry.tree);
  if (entry.version) assert.equal(
    git(root, "rev-parse", "refs/tags/" + entry.version + "^{commit}").toString().trim(), entry.revision);
}
