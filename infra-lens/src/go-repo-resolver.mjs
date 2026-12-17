import { execFileSync } from "node:child_process";
import { posix, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { goSource } from "./go-packages.mjs";

const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const stable = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const project = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const modulePath = /^[\w.-]+(?:\/[\w.~+-]+)*$/;
function matchesMajor(module, version) {
  const major = Number(version.slice(1).split(".")[0]);
  const suffix = module.startsWith("gopkg.in/")
    ? /\.v(\d+)(?:-unstable)?$/.exec(module) : /\/v([2-9]|[1-9]\d+)$/.exec(module);
  if (suffix) return Number(suffix[1]) === major;
  return !module.startsWith("gopkg.in/") && major <= 1;
}
const within = (value, prefix) => value === prefix || value.startsWith(prefix + "/");
const rootFile = (dir, file) => dir === "." ? file : dir + "/" + file;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0",
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
};
function git(root, args, input) {
  return execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-C", root, ...args],
    { env, input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 96 * 1024 * 1024, timeout: 30000, windowsHide: true });
}
function gitText(root, args) {
  return git(root, args).toString("utf8").trim();
}

// Use Git objects, not mutable working files or symlinks, and read content
// in batches. A command error aborts rather than returning a partial graph.
function objects(root, hashes) {
  const result = new Map();
  for (let i = 0; i < hashes.length; i += 128) {
    const pending = hashes.slice(i, i + 128);
    const data = git(root, ["cat-file", "--batch"], pending.join("\n") + "\n");
    let offset = 0;
    for (const hash of pending) {
      const newline = data.indexOf(10, offset);
      const [identity, kind, length] = data.subarray(offset, newline).toString().split(" ");
      const size = Number(length);
      const end = newline + 1 + size;
      if (newline < 0 || identity !== hash || kind !== "blob" || !Number.isSafeInteger(size) ||
          size < 0 || data[end] !== 10) throw Error("Incomplete pinned Git blob batch.");
      result.set(hash, data.subarray(newline + 1, end).toString("utf8"));
      offset = end + 1;
    }
    if (offset !== data.length) throw Error("Unexpected pinned Git blob output.");
  }
  return result;
}

function manifest(text, file) {
  let group, name;
  const require = new Map(), replace = [], exclude = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const fields = [];
    let comment = "";
    for (const [token] of raw.matchAll(/\/\/.*$|"(?:\\.|[^"\\])*"|[^\s]+/g)) {
      if (token.startsWith("//")) { comment = token.slice(2).trim(); break; }
      fields.push(token.startsWith('"') ? JSON.parse(token) : token);
    }
    if (!fields.length) continue;
    if (group && fields.length === 1 && fields[0] === ")") { group = undefined; continue; }
    const directive = group ?? fields.shift();
    if (!group && fields.length === 1 && fields[0] === "(") {
      if (!["require", "replace", "exclude", "retract", "tool", "godebug", "ignore"].includes(directive)) {
        throw Error(`Unsupported go.mod group at ${file}:${index + 1}.`);
      }
      group = directive; continue;
    }
    const [path, version] = fields;
    const line = index + 1;
    if (directive === "module") {
      if (group || name || fields.length !== 1 || !modulePath.test(path)) throw Error(`Invalid module at ${file}:${line}.`);
      name = path;
    } else if (directive === "require") {
      if (fields.length !== 2 || !modulePath.test(path) || !/^v\S+$/.test(version) || require.has(path)) {
        throw Error(`Invalid or duplicate require at ${file}:${line}.`);
      }
      require.set(path, { module: path, version, line, indirect: comment === "indirect" });
    } else if (directive === "replace" || directive === "exclude") {
      const arrow = fields.indexOf("=>");
      if (!modulePath.test(path) || (directive === "replace"
        ? ![1, 2].includes(arrow) || ![1, 2].includes(fields.length - arrow - 1) ||
          (arrow === 2 && !/^v\S+$/.test(version))
        : fields.length !== 2 || !/^v\S+$/.test(version))) throw Error(`Invalid ${directive} at ${file}:${line}.`);
      (directive === "replace" ? replace : exclude).push({ module: path,
        version: version === "=>" ? undefined : version, line });
    } else if (!["go", "toolchain", "retract", "tool", "godebug", "ignore"].includes(directive)) {
      throw Error(`Unsupported go.mod directive at ${file}:${line}.`);
    }
  }
  if (group || !name) throw Error(`Incomplete go.mod at ${file}.`);
  return { name, require, replace, exclude };
}

function pinnedRepository({ id, repo, checkout, revision }, base) {
  if (typeof id !== "string" || !/^[\w.-]+$/.test(id) || typeof repo !== "string" || !project.test(repo) ||
      repo.split("/").some(part => part === "." || part === "..") || typeof checkout !== "string" ||
      !checkout || typeof revision !== "string" || !sha.test(revision)) {
    throw Error("Invalid catalog entry; use a local Git root and full commit.");
  }
  const root = resolve(base, checkout);
  if (gitText(root, ["rev-parse", "--show-prefix"]) !== "" ||
      gitText(root, ["rev-parse", "--verify", revision + "^{commit}"]) !== revision) {
    throw Error(`Catalog snapshot is not a repository root with the given commit: ${id}.`);
  }
  const remote = gitText(root, ["config", "--local", "--get", "remote.origin.url"]);
  const expected = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+\/[^/]+?)(?:\.git)?\/?$/i)?.[1];
  if (expected?.toLowerCase() !== repo.toLowerCase()) throw Error(`Catalog origin mismatch: ${id}.`);
  return root;
}

function snapshot(entry, base) {
  const { id, repo, revision, version, moduleDir = "." } = entry;
  if (typeof moduleDir !== "string" ||
      (moduleDir !== "." && (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(moduleDir) ||
        moduleDir.split("/").some(part => part === "." || part === ".." || part === ".git"))) ||
      (version !== undefined && (typeof version !== "string" || !stable.test(version) || /(?:^|\/)v\d+$/.test(moduleDir)))) {
    throw Error("Invalid catalog module directory or release version.");
  }
  const root = pinnedRepository(entry, base);
  // Go tags for nested modules are prefixed with their repository subdirectory.
  if (version && gitText(root, ["rev-parse", "--verify", `refs/tags/${rootFile(moduleDir, version)}^{commit}`]) !== revision) {
    throw Error(`Catalog release tag does not point at the pinned commit: ${id}.`);
  }
  const treeArgs = ["ls-tree", "-r", "-z", "--full-tree", revision];
  if (moduleDir !== ".") treeArgs.push("--", moduleDir + "/");
  const entries = new Map();
  for (const row of git(root, treeArgs).toString("utf8").split("\0")) {
    const match = /^(100644|100755) blob ([a-f0-9]+)\t([\s\S]+)$/.exec(row);
    if (match && sha.test(match[2])) entries.set(match[3], match[2]);
  }
  const file = rootFile(moduleDir, "go.mod");
  if (!entries.has(file)) throw Error(`No regular pinned go.mod in catalog snapshot: ${id}.`);
  const mod = manifest(objects(root, [entries.get(file)]).get(entries.get(file)), file);
  if (version && !matchesMajor(mod.name, version)) throw Error(`Catalog release has a mismatched Go module major: ${id}.`);
  return { id, repo, root, revision, version, moduleDir, file, entries, mod };
}

// A caller supplies an allowlist, not a request to traverse a remote host.
export function resolveGoOrganization(inventory, base, { importPath, to, symbol } = {}) {
  if (!inventory || inventory.version !== 1 || typeof inventory.organization !== "string" ||
      !/^[a-z0-9][a-z0-9-]*$/i.test(inventory.organization) || !Array.isArray(inventory.repositories) ||
      inventory.repositories.length < 1 || inventory.repositories.length > 100) {
    throw Error("Expected a version 1 organization inventory with 1–100 pinned repositories.");
  }
  const snapshots = [], scope = [], seen = new Set();
  for (const [index, entry] of inventory.repositories.entries()) {
    const { repo, revision, checkout, availability } = entry ?? {};
    if (typeof repo !== "string" || !project.test(repo) ||
        [".", ".."].includes(repo.split("/")[1]) ||
        repo.split("/")[0].toLowerCase() !== inventory.organization.toLowerCase()) {
      throw Error("Organization inventory contains a repository outside the authorized owner.");
    }
    const key = repo.toLowerCase() + "@" + (revision ?? "");
    if (seen.has(key)) throw Error("Duplicate pinned organization repository.");
    seen.add(key);
    if (availability === "unavailable" && checkout === undefined && revision === undefined) {
      scope.push({ repo, status: "unavailable", modules: [] });
      continue;
    }
    if (availability !== undefined) throw Error("Unsupported repository availability.");
    const baseEntry = { repo, revision, checkout, id: "org-" + (index + 1) };
    const root = pinnedRepository(baseEntry, base);
    const rows = git(root, ["ls-tree", "-r", "-z", "--full-tree", revision]).toString("utf8").split("\0");
    const modulePaths = rows.flatMap(row =>
      /^100(?:644|755) blob [a-f0-9]+\t((?:[\w.-]+\/)*go\.mod)$/.exec(row)?.[1] ?? [])
      .filter(file => file.split("/").slice(0, -1).every(part => !/^(?:[._]|vendor$|testdata$)/.test(part))).sort();
    const tags = gitText(root, ["for-each-ref", "--points-at=" + revision, "--format=%(refname:strip=2)", "refs/tags/"]).split("\n");
    const modules = [];
    for (const [j, file] of modulePaths.entries()) {
      const moduleDir = posix.dirname(file), id = baseEntry.id + "." + (j + 1);
      const prefix = moduleDir === "." ? "" : moduleDir + "/";
      const versions = tags.filter(tag => tag.startsWith(prefix)).map(tag => tag.slice(prefix.length)).filter(v => stable.test(v));
      const version = versions.length === 1 && !/(?:^|\/)v\d+$/.test(moduleDir) ? versions[0] : undefined;
      snapshots.push({ ...baseEntry, id, moduleDir, version });
      modules.push({ id, file, ...(version ? { version } : {
        release: versions.length > 1 ? "ambiguous-local-release" :
          versions.length ? "unsupported-module-release-layout" : "no-stable-release-at-pin",
      }) });
    }
    scope.push({ repo, revision, status: modules.length ? "go-modules-observed" : "no-eligible-go-module-observed", modules });
  }
  const result = resolveGoRepositories({ version: 1, snapshots }, base, { importPath, to, symbol, allowEmpty: true });
  return { ...result, inventory: { organization: inventory.organization, completeness: "authorized-input-only", repositories: scope } };
}

const CALL_INPUT_BUDGET = 8 * 1024 * 1024;
function inspectDirectCalls(tasks) {
  if (!tasks.length) return [];
  const input = JSON.stringify(tasks.map(({ request }) => request));
  if (Buffer.byteLength(input) > CALL_INPUT_BUDGET) throw Error("Go symbol query exceeds the 8 MiB source budget.");
  const helper = fileURLToPath(new URL("../bin/go-source-calls.go", import.meta.url));
  const goEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:GO|CGO|GCCGO)/i.test(key))),
    GOENV: "off", GO111MODULE: "off", GOWORK: "off", GOTOOLCHAIN: "local",
    GOPROXY: "off", GOSUMDB: "off", GOVCS: "*:off", CGO_ENABLED: "0",
  };
  let output;
  try {
    output = execFileSync("go", ["run", helper], {
      input, env: goEnv, cwd: tmpdir(), timeout: 120000, maxBuffer: 8 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"], encoding: "utf8", windowsHide: true,
    });
  } catch {
    throw Error("Optional Go source analyzer failed. Ensure Go 1.22+ is installed and the temporary build cache is writable.");
  }
  const rows = JSON.parse(output);
  if (!Array.isArray(rows) || rows.length !== tasks.length) throw Error("Incomplete Go symbol analyzer result.");
  return rows.map((row, index) => {
    const { source, target } = tasks[index];
    return {
      from: source.id, to: target.id, kind: "direct-qualified-go-call",
      status: row.status,
      definitions: row.definitions.map(p => ref(target, p.file, p.line)),
      calls: row.calls.map(p => ref(source, p.file, p.line)),
      unparsed: row.unparsed,
    };
  });
}

function inModule(s, file) {
  const relative = posix.relative(s.moduleDir, file);
  if (relative.startsWith("../")) return false;
  const dirs = relative.split("/").slice(0, -1);
  return dirs.every((part, i) => !/^(?:[._]|vendor$|testdata$)/.test(part) &&
    !s.entries.has(rootFile(s.moduleDir, dirs.slice(0, i + 1).join("/") + "/go.mod")));
}

const ref = (s, file, line) => ({ repo: s.repo, revision: s.revision, file, line });
const production = file => /\.go$/.test(file) && !/(?:^|\/)[._][^/]*$|_test\.go$/.test(file);

export function resolveGoRepositories(catalog, base, { from, importPath, to, symbol, allowEmpty = false } = {}) {
  if (!catalog || catalog.version !== 1 || !Array.isArray(catalog.snapshots) ||
      (!allowEmpty && !catalog.snapshots.length) || catalog.snapshots.length > 100 ||
      catalog.snapshots.some(entry => !entry || typeof entry !== "object") ||
      (importPath !== undefined && (typeof importPath !== "string" || !modulePath.test(importPath)))) {
    throw Error("Expected a version 1 catalog with 1–100 snapshots and an optional exact import path.");
  }
  const ids = catalog.snapshots.map(entry => entry.id);
  if (new Set(ids).size !== ids.length) throw Error("Duplicate catalog IDs.");
  if (from !== undefined && !ids.includes(from)) throw Error("Unknown source catalog ID.");
  const snapshots = catalog.snapshots.map(entry => snapshot(entry, base));
  const selected = snapshots.find(s => s.id === to);
  if (to !== undefined && (!selected || !selected.version)) throw Error("Unknown or unversioned target catalog ID.");
  if (selected && importPath !== undefined && !within(importPath, selected.mod.name)) {
    throw Error("Requested import does not belong to the target module.");
  }
  if (symbol !== undefined && (!selected || !importPath ||
      typeof symbol !== "string" || !/^\p{Lu}[\p{L}\p{Nd}_]*$/u.test(symbol))) {
    throw Error("Pass one exported Go function name with --symbol, --to and --import.");
  }
  const edges = [], unresolved = [], scanned = [], callTasks = [];
  let callBytes = 0;
  for (const s of snapshots.filter(entry => from === undefined || entry.id === from)) {
    const files = [...s.entries.keys()].filter(file => production(file) && inModule(s, file)).sort();
    const blobs = objects(s.root, [...new Set(files.map(file => s.entries.get(file)))]);
    const sites = new Map();
    for (const file of files) {
      const imports = goSource(file, blobs.get(s.entries.get(file)))?.imports ?? [];
      for (const imp of imports) {
        if ((importPath !== undefined && imp.path !== importPath) ||
            (selected && !within(imp.path, selected.mod.name))) continue;
        if (!sites.has(imp.path)) sites.set(imp.path, []);
        sites.get(imp.path).push(ref(s, file, imp.line));
      }
    }
    scanned.push({ id: s.id, eligibleGoFiles: files.length, observedImportPaths: sites.size });
    for (const [path, imports] of sites) {
      const known = snapshots.filter(t => within(path, t.mod.name));
      const requirements = [...s.mod.require.values()].filter(r => within(path, r.module));
      // Standard-library paths do not look like external module paths.
      if (!known.length && !requirements.length && !path.split("/")[0].includes(".") && path !== importPath) continue;
      if (within(path, s.mod.name) && !known.some(t => t.mod.name.length > s.mod.name.length) && !requirements.length) continue;
      const row = { from: s.id, importPath: path, imports };
      const miss = (reason, extra = {}) => unresolved.push({ ...row, reason, ...extra });
      if (requirements.length !== 1) { miss(requirements.length ? "overlapping-requirements" : "no-declared-requirement"); continue; }
      const req = requirements[0];
      const requirement = { ...ref(s, s.file, req.line), module: req.module, version: req.version, indirect: req.indirect };
      const override = [...s.mod.replace, ...s.mod.exclude].find(r => within(path, r.module) &&
        (!r.version || r.version === req.version || r.module !== req.module));
      if (override) { miss("module-override-not-resolved", { requirement, override: ref(s, s.file, override.line) }); continue; }
      if (!stable.test(req.version)) { miss("unsupported-declared-version", { requirement }); continue; }
      if (!matchesMajor(req.module, req.version)) { miss("module-major-mismatch", { requirement }); continue; }
      if (known.some(t => t.mod.name.length > req.module.length && within(t.mod.name, req.module))) {
        miss("overlapping-catalog-modules", { requirement }); continue;
      }
      const targets = known.filter(t => t.mod.name === req.module && t.version === req.version);
      if (targets.length !== 1) {
        miss(targets.length ? "ambiguous-catalog" : "missing-pinned-version", { requirement,
          candidates: known.filter(t => t.mod.name === req.module).map(t => ({ id: t.id, version: t.version, revision: t.revision })) });
        continue;
      }
      const [t] = targets;
      if (selected && t.id !== selected.id) {
        miss("different-declared-pin", { requirement, to: t.id }); continue;
      }
      const dir = rootFile(t.moduleDir, path.slice(req.module.length).replace(/^\//, "")).replace(/\/$/, "") || ".";
      const targetFiles = [...t.entries.keys()].filter(file => posix.dirname(file) === dir &&
        production(file) && inModule(t, file)).sort();
      const targetBlobs = objects(t.root, [...new Set(targetFiles.map(file => t.entries.get(file)))]);
      const packages = targetFiles.map(file => goSource(file, targetBlobs.get(t.entries.get(file)))).filter(Boolean);
      if (new Set(packages.map(p => p.name)).size !== 1 || packages[0].name === "main") {
        miss("package-not-confirmed-at-pin", { requirement, to: t.id }); continue;
      }
      const pkg = packages[0];
      if (symbol !== undefined && s.repo.toLowerCase() !== t.repo.toLowerCase()) {
        const sources = [...new Set(imports.map(site => site.file))].sort().map(file => ({ file, text: blobs.get(s.entries.get(file)) }));
        const targets = targetFiles.map(file => ({ file, text: targetBlobs.get(t.entries.get(file)) }));
        for (const file of [...sources, ...targets]) callBytes += Buffer.byteLength(file.text);
        if (callBytes > CALL_INPUT_BUDGET) throw Error("Go symbol query exceeds the 8 MiB source budget.");
        callTasks.push({ source: s, target: t, request: { importPath: path, package: pkg.name, symbol, sources, targets } });
      }
      edges.push({ ...row, kind: "go-import-at-declared-version", requirement, to: t.id,
        package: { ...ref(t, pkg.file, pkg.line), name: pkg.name, directory: dir }, crossRepository: s.repo.toLowerCase() !== t.repo.toLowerCase() });
    }
  }
  return { version: 1, scope: "static-declared-requirements", buildSelectionVerified: false,
    snapshots: snapshots.map(({ id, repo, revision, version, moduleDir, mod }) => ({
      id, repo, revision, version, moduleDir, module: mod.name,
    })), scanned, query: { from: from ?? null, importPath: importPath ?? null, ...(selected ? { to, direction: "incoming" } : {}),
      status: edges.length || unresolved.length ? "observed" : "no-matching-external-import-observed",
    }, edges, unresolved, ...(symbol !== undefined ? {
      symbolEvidence: { symbol, status: callTasks.length ? "evaluated" : "no-eligible-cross-repository-edges",
        scope: "direct-qualified-static-syntax-only", rows: inspectDirectCalls(callTasks) },
    } : {}) };
}
