import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { assertBlob, git, offline } from "./sources.mjs";

const oid = /^[a-f0-9]{40}$/;
const safePath = path => path.split("/").every(segment =>
  /^[\w.-]+$/.test(segment) && ![".", "..", ".git"].includes(segment.toLowerCase()));

export function reviewedGitBlob(root, revision, file, expected) {
  assert.ok(oid.test(revision) && oid.test(expected) && safePath(file));
  const entry = git(root, "ls-tree", "-z", revision, "--", file).toString();
  const match = /^100(?:644|755) blob ([0-9a-f]{40})\t([^\x00]+)\x00$/.exec(entry);
  assert.equal(match?.[2], file, "Expected a pinned regular file: " + file);
  assert.equal(match[1], expected, "Reviewed blob changed at the pinned tree path: " + file);
  return match[1];
}

export function readReviewedBlob(root, revision, file, expected) {
  const hash = reviewedGitBlob(root, revision, file, expected);
  const bytes = git(root, "cat-file", "blob", hash);
  assertBlob(bytes, expected, file);
  return bytes;
}

const transient = /(?:HTTP (?:408|500|502|503|504)\b|connection (?:reset by peer|timed out)|could not resolve host|temporary failure in name resolution)/i;

export async function retryGit(run, { sleep = delay, notice = line => console.warn(line) } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return run();
    } catch (error) {
      const stderr = String(error?.stderr ?? "");
      // Git does not expose Retry-After here. Never guess an interval for a
      // rate limit, or retry an authorization, integrity, or other permanent error.
      if (attempt >= 2 || /429|fsck|corrupt|checksum/i.test(stderr) || !transient.test(stderr)) throw error;
      const ms = 1000 * 2 ** attempt;
      notice("Transient Git fetch interrupted fixture acquisition; retry in " + ms + " ms");
      await sleep(ms);
    }
  }
}

function networkGit(root, args, input) {
  return execFileSync("git", ["-C", root, ...args], {
    env: { ...offline, GIT_ALLOW_PROTOCOL: "https" }, input, stdio: ["pipe", "pipe", "pipe"], timeout: 120_000,
  });
}

export async function fetchReviewedStore(root, repo, revision, blobs, { bare = true } = {}) {
  assert.ok(safePath(repo) && repo.includes("/") && oid.test(revision));
  networkGit(root, ["init", "--quiet", ...(bare ? ["--bare"] : []), "--template="]);
  networkGit(root, ["remote", "add", "origin", "https://github.com/" + repo + ".git"]);
  const fetch = ["-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--no-tags",
    "--no-recurse-submodules", "--no-auto-maintenance", "--filter=blob:none"];
  await retryGit(() => networkGit(root, [...fetch, "--depth=1", "origin", revision]));
  assert.equal(git(root, "rev-parse", "--verify", revision + "^{commit}").toString().trim(), revision);
  const wants = [...new Set(Object.entries(blobs).map(([file, hash]) => reviewedGitBlob(root, revision, file, hash)))];
  assert.ok(wants.length > 0, "Reviewed fixtures must name Git blobs");
  // Send one Git fetch per fixture, not a URL call for every file. Verify each
  // object again offline before any bytes enter the replay input.
  await retryGit(() => networkGit(root, [...fetch, "--stdin", "origin"], wants.join("\n") + "\n"));
}
