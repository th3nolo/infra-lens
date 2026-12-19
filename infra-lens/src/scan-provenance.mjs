import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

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

const CHECKOUT_ATTRS = ["eol", "text", "filter", "working-tree-encoding", "ident"];

function lfFromUniformCrlf(bytes) {
  if (bytes.includes(0)) return null;
  const lf = Buffer.allocUnsafe(bytes.length);
  let size = 0, count = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === 10) return null;
    if (byte === 13) {
      if (bytes[i + 1] !== 10) return null;
      lf[size++] = 10;
      i++;
      count++;
    } else lf[size++] = byte;
  }
  return count ? lf.subarray(0, size) : null;
}

function attributesMatch(root, paths, expected, digest) {
  const attrs = new Set();
  for (const path of paths) {
    let prefix = "";
    attrs.add(".gitattributes");
    for (const part of path.split("/").slice(0, -1)) {
      prefix += part + "/";
      attrs.add(prefix + ".gitattributes");
    }
  }
  const realRoot = realpathSync(root);
  for (const attr of attrs) {
    const pinned = expected.get(attr);
    const file = join(realRoot, attr);
    let stat;
    try { stat = lstatSync(file); }
    catch (error) {
      if (error.code === "ENOENT" && !pinned) continue;
      return false;
    }
    if (!pinned || !/^100(?:644|755)$/.test(pinned.mode) || !stat.isFile() || stat.size > 2 * 1024 * 1024) return false;
    const resolved = relative(realRoot, realpathSync(file));
    if (!resolved || isAbsolute(resolved) || resolved === ".." || resolved.startsWith(".." + sep)) return false;
    if (digest(readFileSync(file)) !== pinned.oid) return false;
  }
  return true;
}

function pinnedCrlf(root, sha, paths, expectedAttrs, digest) {
  let isolated;
  try {
    if (!attributesMatch(root, paths, expectedAttrs, digest)) return false;
    const objectPath = git(root, ["rev-parse", "--git-path", "objects"]).replace(/\r?\n$/, "");
    if (!objectPath) return false;
    const objects = resolve(root, objectPath);
    isolated = mkdtempSync(join(tmpdir(), "infra-lens-attrs-"));
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_ATTR_NOSYSTEM: "1",
      GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
    const local = (args, input, extraEnv = {}) => execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=" + devNull, ...args], {
      cwd: isolated, env: { ...env, ...extraEnv }, encoding: "utf8", input,
      windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    });
    local(["init", "--bare", "--template=", "--quiet", ...(sha.length === 64 ? ["--object-format=sha256"] : [])]);
    // Git sees the source object database but no source config, index, or attrs.
    const gitDir = "--git-dir=" + isolated;
    const pinned = { GIT_OBJECT_DIRECTORY: objects };
    const version = /^git version (\d+)\.(\d+)(?:[.\s]|$)/.exec(local(["--version"]));
    const supportsSource = version && (+version[1] > 2 || (+version[1] === 2 && +version[2] >= 40));
    if (!supportsSource) {
      // Git <2.40 has no check-attr --source. Populate only a temporary index
      // from the pinned commit, without updating a checkout or running filters.
      pinned.GIT_INDEX_FILE = join(isolated, "index");
      local([gitDir, "read-tree", sha], undefined, pinned);
    }
    const values = local([gitDir, "check-attr", supportsSource ? "--source=" + sha : "--cached",
      "--stdin", "-z", ...CHECKOUT_ATTRS], paths.join("\0") + "\0", pinned).split("\0");
    if (values.pop() !== "" || values.length !== paths.length * CHECKOUT_ATTRS.length * 3) return false;
    let next = 0;
    return paths.every(path => {
      const attrs = {};
      for (const attr of CHECKOUT_ATTRS) {
        if (values[next++] !== path || values[next++] !== attr) return false;
        attrs[attr] = values[next++];
      }
      return attrs.eol === "crlf" && ["set", "unspecified"].includes(attrs.text) &&
        CHECKOUT_ATTRS.slice(2).every(attr => ["unspecified", "unset"].includes(attrs[attr]));
    });
  } catch { return false; }
  finally { if (isolated) rmSync(isolated, { force: true, recursive: true }); }
}

// Pin the tree before reading the first file. Hash the exact bytes already
// read by scanInputs, so a clean index cannot vouch for an edited worktree.
export function beginRevision(root) {
  const sha = detectGitCommitSha(root);
  if (!sha) return null;
  const blobs = new Map(), expectedAttrs = new Map();
  try {
    for (const row of git(root, ["ls-tree", "-rz", sha, "--", "."]).split("\0")) {
      const tab = row.indexOf("\t");
      if (tab < 0) continue;
      const [mode, type, oid] = row.slice(0, tab).split(" ");
      const path = row.slice(tab + 1);
      if (type === "blob") {
        blobs.set(path, { mode, oid });
        if (path === ".gitattributes" || path.endsWith("/.gitattributes")) expectedAttrs.set(path, { mode, oid });
      }
    }
  } catch {
    return null;
  }
  const algorithm = sha.length === 64 ? "sha256" : "sha1";
  let matches = true;
  const normalized = [];
  const digest = bytes => createHash(algorithm).update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  return {
    check(path, bytes) {
      if (!matches) return;
      const expected = blobs.get(path);
      if (!expected || digest(bytes) !== expected.oid) {
        const lf = expected && /^100(?:644|755)$/.test(expected.mode) ? lfFromUniformCrlf(bytes) : null;
        if (lf && digest(lf) === expected.oid) normalized.push(path);
        else matches = false;
      }
      blobs.delete(path);
    },
    finish(skipped) {
      for (const { path } of skipped) blobs.delete(path);
      return matches && !blobs.size && (!normalized.length || pinnedCrlf(root, sha, normalized, expectedAttrs, digest)) ? sha : null;
    },
    normalizedCount: () => normalized.length,
  };
}

export function scanMetadata(revision, kind, kindOverride, coverage, appliedRules, rules, includeExcerpts, includeVendored = false) {
  const commitSha = revision?.finish(coverage.skipped) ?? null;
  return {
    scannedAt: new Date().toISOString(), commitSha, toolVersion: TOOL_VERSION, kind,
    revisionStatus: commitSha ? "analyzed-files-match" : revision ? "unverified-changes" : "unavailable",
    ...(commitSha && revision.normalizedCount() ? { revisionVerification: {
      scope: "analyzed-files", normalization: "pinned-crlf", normalizedFiles: revision.normalizedCount(),
    } } : {}),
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
