import { execFileSync } from "node:child_process";
import { basename } from "node:path";

const rules = new Map([
  ["go.mod", "go-modules"], ["go.work", "go-workspace"],
  ["package.json", "javascript-packages"], ["tsconfig.json", "typescript-config"],
  ["pnpm-lock.yaml", "javascript-lockfiles"], ["yarn.lock", "javascript-lockfiles"],
  ["package-lock.json", "javascript-lockfiles"], ["bun.lock", "javascript-lockfiles"],
  ["Cargo.toml", "rust-cargo"], ["Cargo.lock", "rust-lockfiles"],
  ["composer.json", "php-composer"], ["composer.lock", "php-lockfiles"],
  ["pyproject.toml", "python-projects"], ["__manifest__.py", "odoo-addons"],
  ["pom.xml", "maven"], ["build.gradle", "gradle"], ["build.gradle.kts", "gradle"],
  ["DEPS", "deps-files"], ["BUILD.gn", "gn"], [".gn", "gn"],
  ["moz.build", "mozilla-build"], ["Kbuild", "kbuild"], ["Kconfig", "kbuild"],
  ["CMakeLists.txt", "cmake"], ["meson.build", "meson"], ["Makefile", "make"],
  ["BUILD", "bazel-candidates"], ["BUILD.bazel", "bazel-candidates"],
  ["MODULE.bazel", "bazel-candidates"], ["WORKSPACE.bazel", "bazel-candidates"],
  [".gitmodules", "git-submodule-config"],
]);

const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0",
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
};
function git(root, args) {
  try {
    return execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-C", root, ...args],
      {env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 128 * 1024 * 1024, timeout: 30_000});
  } catch {
    throw new Error("Cannot read complete local Git metadata within limits. Check the Git root and commit.");
  }
}

const sampleLimit = 6;
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const rank = (a, b) => a.path.split("/").length - b.path.split("/").length || compare(a.path, b.path);

/** Inventory committed entry points only. Paths and Git object IDs are evidence of presence, not dependency edges. */
export function discoverRepository(root, revision) {
  if (typeof root !== "string" || !root || (revision !== undefined &&
      (typeof revision !== "string" || !commit.test(revision)))) {
    throw Error("Pass a local Git root and optionally a full commit ID.");
  }
  if (git(root, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]).toString() !== "true\n\n") {
    throw Error("Pass the repository root, not a subdirectory or bare repository.");
  }
  const resolved = git(root, ["rev-parse", "--verify", (revision ?? "HEAD") + "^{commit}"]).toString().trim();
  if (!commit.test(resolved) || (revision !== undefined && resolved !== revision)) {
    throw Error("Revision must identify a commit, not a tag or another object.");
  }
  const tree = git(root, ["ls-tree", "-r", "-z", "--full-tree", resolved]);
  const signals = new Map();
  let tracked = 0, regular = 0;
  const submodules = {count: 0, samples: []};
  function add(group, record) {
    group.count += 1;
    if (group.samples.length === sampleLimit && rank(record, group.samples.at(-1)) >= 0) return;
    group.samples.push(record);
    group.samples.sort(rank);
    if (group.samples.length > sampleLimit) group.samples.pop();
  }
  for (let i = 0; i < tree.length;) {
    const end = tree.indexOf(0, i), tab = tree.indexOf(9, i);
    if (end < 0 || tab < 0 || tab > end) throw Error("Incomplete Git tree entry.");
    const [mode, kind, oid] = tree.toString("ascii", i, tab).split(" ");
    const bytes = tree.subarray(tab + 1, end);
    const path = bytes.toString("utf8");
    i = end + 1;
    tracked += 1;
    if (kind === "blob" && (mode === "100644" || mode === "100755")) regular += 1;
    // Never report a source path after lossy decoding.
    if (!Buffer.from(path).equals(bytes)) continue;
    if (mode === "160000" && kind === "commit") {
      add(submodules, {path, revision: oid});
      continue;
    }
    if (kind !== "blob" || !["100644", "100755"].includes(mode)) continue;
    const family = rules.get(basename(path));
    if (!family) continue;
    if (!signals.has(family)) signals.set(family, {family, count: 0, samples: []});
    add(signals.get(family), {path, blob: oid});
  }
  return {
    schemaVersion: 1, revision: resolved, tracked, regular, sampleLimit,
    signals: [...signals.values()].sort((a, b) => compare(a.family, b.family)),
    submodules, relationshipsComputed: false,
    next: signals.has("go-modules") ? [{command: "go-resolve", requires: "host-approved pinned module catalog"}] : [],
    limits: ["Committed paths only; no source bytes, working-tree files, or network.",
      "Samples are capped, and non-UTF-8 paths are omitted from signals.",
      "Signals are filename matches, not build, symbol, or runtime relationships.",
      "Empty signals mean no recognized entry points, not no dependencies."],
  };
}
