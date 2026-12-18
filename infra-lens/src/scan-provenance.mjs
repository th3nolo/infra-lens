import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const TOOL_VERSION = "2.3.0";
const MAX_EXCERPT_BYTES = 8192;

function git(root, args) {
  return execFileSync("git", ["--no-optional-locks", "--no-replace-objects", "-c", "core.fsmonitor=false", ...args], {
    cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
      GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
    maxBuffer: Infinity,
  });
}

export function detectGitCommitSha(root) {
  try {
    const sha = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
    return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

// Pin the tree before reading the first file. Hash the exact bytes already
// read by scanInputs, so a clean index cannot vouch for an edited worktree.
export function beginRevision(root) {
  const sha = detectGitCommitSha(root);
  if (!sha) return null;
  const blobs = new Map();
  try {
    for (const row of git(root, ["ls-tree", "-rz", sha, "--", "."]).split("\0")) {
      const tab = row.indexOf("\t");
      if (tab < 0) continue;
      const [, type, oid] = row.slice(0, tab).split(" ");
      if (type === "blob") blobs.set(row.slice(tab + 1), oid);
    }
  } catch {
    return null;
  }
  const algorithm = sha.length === 64 ? "sha256" : "sha1";
  let matches = true;
  return {
    check(path, bytes) {
      if (!matches) return;
      const expected = blobs.get(path);
      matches = !!expected && createHash(algorithm).update("blob " + bytes.length + "\0").update(bytes).digest("hex") === expected;
      blobs.delete(path);
    },
    finish(skipped) {
      for (const { path } of skipped) blobs.delete(path);
      return matches && !blobs.size ? sha : null;
    },
  };
}

export function scanMetadata(revision, kind, kindOverride, coverage, appliedRules, rules, includeExcerpts, includeVendored = false) {
  const commitSha = revision?.finish(coverage.skipped) ?? null;
  return {
    scannedAt: new Date().toISOString(), commitSha, toolVersion: TOOL_VERSION, kind,
    revisionStatus: commitSha ? "analyzed-files-match" : revision ? "unverified-changes" : "unavailable",
    config: {
      kindOverride, includeExcerpts, includeVendored,
      limits: { capsApplied: coverage.capsApplied, contextLinesPerSide: includeExcerpts ? 1 : 0, maxExcerptBytes: MAX_EXCERPT_BYTES },
      appliedRules,
      coverage: { total: coverage.total, analyzed: coverage.analyzed.length, skipped: coverage.skipped.length },
    },
    rules,
  };
}

// Use byte offsets in the original buffer. Native sites arrive in line order.
// Keep at most one adjacent line on each side. Never truncate a matched line
// or replace invalid UTF-8 with invented characters.
export function captureExcerpts(out, bytes, sites, withContext = true) {
  let line = 1, start = 0, previous = 0;
  for (const site of sites) {
    const key = site.file + ":" + site.line;
    if (out.has(key)) continue;
    while (line < site.line) {
      previous = start;
      const lf = bytes.indexOf(10, start);
      if (lf === -1) return;
      start = lf + 1;
      line++;
    }
    const lf = bytes.indexOf(10, start);
    const next = lf === -1 ? -1 : bytes.indexOf(10, lf + 1);
    const end = lf === -1 ? bytes.length : lf;
    const contextEnd = next === -1 ? bytes.length : next;
    function quote(from, to, firstLine) {
      if (to < bytes.length && bytes[to - 1] === 13) to--;
      if (to <= from || to - from > MAX_EXCERPT_BYTES) return null;
      const span = bytes.subarray(from, to);
      if (!isUtf8(span)) return null;
      return { excerpt: span.toString("utf8"), excerptStartLine: firstLine };
    }
    out.set(key, (withContext && quote(previous, contextEnd, Math.max(1, line - 1))) || quote(start, end, line)
      || { excerptUnavailable: "The matched line exceeds the byte limit or is not valid UTF-8." });
  }
}
