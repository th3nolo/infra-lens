import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isUtf8 } from "node:buffer";
import { pinPath, manifestPath, isSetupDeclaration, vendorModulesPath, readDependencyDeclarations } from "./dependency-inputs.mjs";

const repoId = /^[\w-]+\/[\w.-]+$/u;
const gitOid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const vendorPath = /(?:^|\/)(?:contrib|third[_-]?party|deps|vendor)\//iu;
const directVendorPath = /(?:^|\/)(?:contrib|third[_-]?party|deps|vendor)\/[^/]+$/iu;
const secretUrl = /:\/\/[^\s/@"']+@|:\/\/[^\s"']*[?#][^\s"']*(?:token|secret|key|password|signature|credential)=/iu;
const credentialKey = /(?:["'](?:[\w.-]*[_.-])?(?:auth(?:[_-]?token)?|token|access[_-]?token|(?:api|access|private)[_-]?key|pass(?:word|wd)?|secret|credential)["']|\b(?:password|token|secret|credential))\s*[:=]/iu;
const maxQuoteLength = 8192;
const maxDependencyInputLength = 2 * 1024 * 1024;
const quoteStatus = row => {
  // Detect conventional password-bearing URLs even with JSON slash escapes.
  const normalized = row.replace(/\\\//gu, "/").replace(/\\u00(?:2f|3a|40)/giu, match =>
    String.fromCharCode(Number.parseInt(match.slice(2), 16)));
  if (normalized.length > maxQuoteLength) return "too-long";
  const withoutGitUser = normalized.replace(/ssh:\/\/git@github\.com\//giu, "ssh://github.com/");
  return secretUrl.test(withoutGitUser) || credentialKey.test(normalized) ? "sensitive" : "safe";
};
const safeQuote = row => quoteStatus(row) === "safe";
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const defaultMap = JSON.parse(readFileSync(new URL("./dependencies.map.json", import.meta.url), "utf8"));

function validRepo(value) {
  return typeof value === "string" && repoId.test(value) && !value.split("/").some(part => part === "." || part === "..");
}

function githubRepo(value, module = false) {
  if (typeof value !== "string") return null;
  const match = module ? /^github\.com\/([\w-]+\/[\w.-]+)(?:\/[\w./-]+)?$/iu.exec(value)
    : /^(?:(?:https?|git):\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w-]+\/[\w.-]+)\/?$/iu.exec(value);
  const repo = match?.[1].replace(/\.git$/u, "");
  return validRepo(repo) ? repo : null;
}

const safeRef = value => typeof value === "string" && value.length <= 160 &&
  /^[\w.-]+(?:\/[\w.-]+)*$/u.test(value) && !value.includes("..") &&
  value.split("/").every(part => !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"));

function directGitEvidence(record) {
  const {source, url, invalid, ref, branch, tag, rev} = record.directGit;
  // Never emit raw URL userinfo or query strings, including from decoded JSON values.
  if (!safeQuote(url) || url.includes("?") ||
      /^(?!git@github\.com:)[^/\s@]+@[^/\s:]+:/iu.test(url) ||
      /#(?!egg=[\w.-]+$)[^#]*=/u.test(url)) return null;
  const pip = source === "pip-vcs" || source === "pep508-direct";
  const matched = pip ? /^(git\+(?:(?:https?|git):\/\/|ssh:\/\/git@)[^/@#]+\/[^/@#]+\/[^/@#]+)(?:@([^#]+))?(?:#(.*))?$/u.exec(url) : null;
  const egg = /^egg=([\w.-]+)$/u.exec(matched?.[3] ?? "")?.[1];
  const requestedRef = pip ? matched?.[2] : ref;
  const supported = !invalid && (!pip || matched && (!matched[3] || egg)) &&
    (requestedRef === undefined || safeRef(requestedRef));
  const explicitRepo = supported ? githubRepo(pip ? matched[1].slice(4) : url) : null;
  const repoName = explicitRepo?.split("/")[1];
  return {explicitRepo, evidenceSource: source, missingReason: "unsupported-direct-git-reference",
    ...(safeRef(requestedRef) ? {ref: requestedRef} : {}),
    ...(safeRef(branch) ? {branch} : {}), ...(safeRef(tag) ? {tag} : {}), ...(safeRef(rev) ? {rev} : {}),
    ...(egg ? {egg, ...(repoName && egg.toLowerCase() !== repoName.toLowerCase() ? {eggMismatch: true} : {})} : {})};
}

function prepareMap(map) {
  if (map?.schemaVersion !== 1 || !map.entries || typeof map.entries !== "object" || Array.isArray(map.entries)) {
    throw Error("Expected dependency map schemaVersion 1 with entries keyed by exact declared spelling.");
  }
  const entries = new Map(Object.entries(map.entries));
  for (const [key, entry] of entries) {
    if (!key || !entry || typeof entry !== "object" || !validRepo(entry.repo) ||
        (entry.upstream !== undefined && !validRepo(entry.upstream))) {
      throw Error("Dependency map contains an invalid key, repository or upstream identity.");
    }
  }
  return entries;
}

function safePath(path) {
  return typeof path === "string" && !/[\\:\0]/u.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

function directoryExists(root, path) {
  if (!safePath(path)) return false;
  try {
    let current = root;
    for (const part of path.split("/")) {
      current = join(current, part);
      if (!lstatSync(current).isDirectory()) return false;
    }
    return readdirSync(current).some(name => name !== ".git");
  } catch { return false; }
}

function originRepo(root) {
  try {
    const git = args => execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-C", root, ...args], {
      timeout: 3000, maxBuffer: 8192, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8", env: {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))),
        GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0"},
    });
    if (git(["rev-parse", "--is-inside-work-tree", "--show-prefix"]) !== "true\n\n") return null;
    const [url, trailing, ...rest] = git(["config", "--local", "--no-includes", "--null", "--get-all", "remote.origin.url"]).split("\0");
    return trailing === "" && !rest.length ? githubRepo(/^github\.com\/[\w-]+\/[\w.-]+\/?$/iu.test(url) ? "https://" + url : url) : null;
  } catch { return null; }
}

function githubSibling(origin, url) {
  if (!origin || !url) return null;
  // Git treats the remote repo name as the last directory component:
  // ../x is a sibling, whereas ./x is below the repository, not the owner.
  const m = /^\.\.\/([\w.-]+)\/?$/u.exec(url);
  const repo = m && origin.split("/")[0] + "/" + m[1].replace(/\.git$/u, "");
  return validRepo(repo) ? repo : null;
}

function gitlinks(root, commit) {
  if (!gitOid.test(commit || "")) return {links: new Map(), status: "unavailable"};
  try {
    // No lazy fetch, transport, external helper or repository hooks.
    const rows = execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-C", root,
      "ls-tree", "-r", "-z", commit, "--", "."], {timeout: 30_000, maxBuffer: 128 * 1024 * 1024,
      windowsHide: true, stdio: ["ignore", "pipe", "ignore"], env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))),
        GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0",
      }});
    const links = new Map();
    // Convert only gitlink rows; preserve filenames containing whitespace.
    for (let from = 0; from < rows.length;) {
      const to = rows.indexOf(0, from);
      if (to < 0) throw Error("Incomplete tree");
      const row = rows.subarray(from, to);
      from = to + 1;
      if (row.subarray(0, 14).toString("ascii") !== "160000 commit ") continue;
      if (!isUtf8(row)) continue;
      const m = /^160000 commit ([0-9a-f]+)\t([\s\S]+)$/u.exec(row.toString("utf8"));
      if (m && gitOid.test(m[1]) && safePath(m[2])) links.set(m[2], m[1]);
    }
    return {links, status: "read"};
  } catch { return {links: new Map(), status: "unavailable"}; }
}

function readSubmodules(text) {
  const entries = [], rows = text.split(/\r?\n/u);
  let current;
  for (const [i, row] of rows.entries()) {
    if (/^\s*\[/u.test(row)) {
      current = /^\s*\[submodule\s+"(?:[^"\\]|\\.)+"\]\s*(?:[#;].*)?$/iu.test(row) ? {fields: new Map()} : null;
      if (current) entries.push(current);
      continue;
    }
    if (!current) continue;
    const m = /^\s*(path|url|branch)\s*=\s*(.*?)\s*$/iu.exec(row);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const raw = m[2];
    const value = raw.startsWith('"') ? /^"([^"\\]*)"\s*(?:[#;].*)?$/u.exec(raw)?.[1]
      : raw.replace(/\s+[;#].*$/u, "");
    if (current.fields.has(key) || !value) current.invalid = true;
    current.fields.set(key, {value, site: {file: ".gitmodules", line: i + 1, text: row}});
  }
  const byPath = new Map();
  for (const {fields, invalid} of entries) {
    const path = fields.get("path")?.value;
    if (!safePath(path)) continue;
    byPath.set(path, byPath.has(path) || invalid ? null : fields);
  }
  return byPath;
}

function observedManifest(path, text, records) {
  if (!manifestPath.test(path) || !text.trim() ||
      /(?:^|\/)(?:vendor|node_modules|examples?)(?:\/|$)/iu.test(path)) return false;
  if (path.endsWith(".json")) {
    try {
      const obj = JSON.parse(text);
      return Boolean(obj && !Array.isArray(obj) && typeof obj === "object" &&
        (typeof obj.name === "string" && obj.name.trim() || records.length));
    } catch {
      return false;
    }
  }
  if (path.endsWith("go.mod")) return /^module[ \t]+(?:"[^"\r\n]+"|[^\s"]+)[ \t]*(?:\/\/[^\r\n]*)?\r?$/mu.test(text);
  return records.length > 0;
}

export function dependencyCollector(root, map) {
  const mapping = prepareMap(map ?? defaultMap), declarations = [], markers = new Map();
  let submodules = new Map();
  const observedManifests = new Set(), capsApplied = [];
  function citableDeclarations(path, text) {
    const records = readDependencyDeclarations(path, text);
    // Many declarations can share one physical line in a minified manifest.
    // Check it once and count a multi-line declaration at most once.
    const decisions = new Map(), lines = new Set();
    let omittedDeclarations = 0;
    const retained = records.filter(({sites}) => {
      let keep = true, capped = false;
      for (const {line, text} of sites) {
        if (!decisions.has(line)) decisions.set(line, quoteStatus(text));
        const status = decisions.get(line);
        if (status !== "safe") keep = false;
        if (status === "too-long") {
          lines.add(line);
          capped = true;
        }
      }
      if (capped) omittedDeclarations++;
      return keep;
    });
    if (omittedDeclarations) {
      capsApplied.push({path, reason: "dependency-line-too-long", lines: [...lines].sort((a, b) => a - b),
        maxLength: maxQuoteLength, omittedDeclarations});
    } else if (observedManifest(path, text, records)) {
      // A partial manifest cannot support a negative scoped to this file.
      observedManifests.add(path);
    }
    return retained;
  }
  function inspect(path, text, vendor) {
    if (text.length > maxDependencyInputLength) {
      capsApplied.push({path, reason: "dependency-input-too-long", maxLength: maxDependencyInputLength});
      return;
    }
    if (path === ".gitmodules") { submodules = readSubmodules(text); return; }
    if (path === vendorModulesPath) {
      for (const record of citableDeclarations(path, text)) {
        declarations.push({...record,
          explicitRepo: record.vendorReplacements ? null : githubRepo(record.declared, true),
          evidenceSource: "vendor-modules-txt",
          missingReason: record.vendorReplacements ? "vendor-module-replacement-unresolved" : undefined});
      }
      return;
    }
    const dir = path.slice(0, path.lastIndexOf("/"));
    if (vendor || (directVendorPath.test(dir) && /^(?:README|LICENSE)(?:\.[\w.-]+)?$/iu.test(basename(path)))) {
      if (directVendorPath.test(dir) || vendor?.path === dir && vendorPath.test(dir)) {
        for (const [i, row] of text.split(/\r?\n/u).entries()) {
          const url = /(?:upstream|(?:copy|mirror) of)[:\s]+[<(]?(https:\/\/github\.com\/[^\s>)"'`]+)/iu.exec(row)?.[1];
          const repo = githubRepo(url);
          if (repo && safeQuote(row)) {
            const candidate = {repo, site: {file: path, line: i + 1, text: row}};
            const seen = markers.get(dir) ?? [];
            seen.push(candidate);
            markers.set(dir, seen);
          }
        }
      }
      return;
    }
    if (manifestPath.test(path) || pinPath.test(path) || isSetupDeclaration(path)) {
      for (const record of citableDeclarations(path, text)) {
        if (record.directGit) {
          const proof = directGitEvidence(record);
          if (!proof) continue;
          declarations.push({...record, ...proof});
        } else declarations.push(record);
      }
    }
  }

  function finish(trees, commit, skipped = []) {
    const {links, status} = gitlinks(root, commit);
    const results = [...declarations];
    let origin;
    for (const path of [...new Set([...submodules.keys(), ...links.keys()])].sort(compare)) {
      const fields = submodules.get(path);
      const urlField = fields?.get("url");
      const url = urlField?.value && safeQuote(urlField.site.text) ? urlField.value : null;
      const rawPathSite = fields?.get("path")?.site;
      const pathSite = rawPathSite && safeQuote(rawPathSite.text) ? rawPathSite : null;
      const branchField = fields?.get("branch");
      const branch = branchField && safeQuote(branchField.site.text) ? branchField.value : null;
      const sites = [pathSite, url ? urlField.site : null, branch ? branchField.site : null].filter(Boolean);
      // A .gitmodules entry records a declaration; only a pinned mode-160000
      // object shows that this path is actually a submodule.
      const revision = links.get(path) ?? null;
      const absoluteRepo = revision ? githubRepo(url) : null;
      const derivedRepo = revision && !absoluteRepo && url?.startsWith("../")
        ? githubSibling(origin ??= originRepo(root) ?? false, url) : null;
      const explicitRepo = absoluteRepo || derivedRepo;
      let missingReason;
      if (!revision) missingReason = status === "read" ? "gitmodules-entry-without-gitlink" : "gitlinks-unavailable";
      else if (!fields) missingReason = submodules.has(path) ? "ambiguous-gitmodules-entry" : "gitlink-without-gitmodules-entry";
      else if (!explicitRepo) missingReason = url ? "unsupported-submodule-url" : "no-safe-submodule-url";
      results.push({kind: "submodule", declared: url ?? path, path, url: explicitRepo ? `https://github.com/${explicitRepo}` : url,
        branch, revision,
        hasWorkingTree: Boolean(revision && directoryExists(root, path)), explicitRepo, sites,
        ...(derivedRepo ? {evidenceSource: "gitmodules-relative", originRepo: origin} : {}), missingReason});
    }
    const submoduleByPath = new Map(results.filter(record => record.kind === "submodule" && record.revision)
      .map(record => [record.path, record]));
    const explicitVendorPaths = [...new Set([...mapping.keys(), ...markers.keys()])]
      .filter(path => directVendorPath.test(path) && !submoduleByPath.has(path) && directoryExists(root, path));
    const observedVendorPaths = trees.map(tree => tree.path).filter(path => vendorPath.test(path));
    for (const path of [...new Set([...observedVendorPaths, ...explicitVendorPaths])].sort(compare)) {
      const submodule = submoduleByPath.get(path);
      const docMarkers = markers.get(path) ?? [];
      const doc = new Set(docMarkers.map(marker => marker.repo.toLowerCase())).size === 1 ? docMarkers[0] : null;
      results.push({kind: "vendored", declared: path, path,
        explicitRepo: submodule?.explicitRepo || doc?.repo,
        evidenceSource: submodule?.explicitRepo ? submodule.evidenceSource ?? "gitmodules" : doc?.repo ? "upstream-documentation" : undefined,
        sites: [ ...(submodule?.explicitRepo ? submodule.sites : doc ? [doc.site] : []),
          {file: path, line: null, text: path, kind: "directory", origin: "working-tree"}], hasWorkingTree: true});
    }

    const nodesById = new Map(), edges = [], nameMatches = [];
    for (const record of results) {
      const {explicitRepo, evidenceSource, missingReason, hasWorkingTree, directGit, ...edge} = record;
      const evidenceRepo = record.override ? githubRepo(record.override.target, true) : explicitRepo || (record.kind === "manifest" && record.scope === "require" &&
        record.sites[0].file.endsWith("go.mod") ? githubRepo(record.declared, true) : null);
      const mapKey = [evidenceRepo, record.declared].find(key => mapping.has(key));
      // Neither a bare gitlink nor an unpaired .gitmodules URL can be promoted by an operator map.
      const allowedMap = record.scope !== "vendor-modules-txt" && !record.override &&
        (!directGit || Boolean(evidenceRepo)) && (record.kind !== "submodule" || Boolean(record.revision && record.url));
      const mapped = allowedMap ? mapping.get(mapKey) : null;
      const compatible = !evidenceRepo || (mapped && mapped.repo.toLowerCase() === evidenceRepo.toLowerCase());
      const repo = evidenceRepo || mapped?.repo || null;
      const upstream = compatible ? mapped?.upstream ?? null : null;
      const citedMapKey = mapped && compatible ? mapKey : null;
      const identity = repo ? {
        source: record.override ? "go-mod-replace" : evidenceSource ?? (evidenceRepo ? (record.kind === "submodule" ? "gitmodules" : "source") : "operator-map"),
        confidence: evidenceRepo ? "high" : "declared", match: "exact", ...(citedMapKey ? {mapKey: citedMapKey} : {}),
        ...(upstream ? {upstream} : {}),
        ...(conflict(evidenceRepo, mapped) ? {mapConflict: true} : {}),
      } : {source: "unresolved", confidence: "none", match: null, reason: record.override?.ambiguous ? "go-mod-ambiguous-replacement" : record.override?.local ? "go-mod-local-override"
        : record.override ? "go-mod-unsupported-replacement" : missingReason || "no-supported-canonical-identity"};
      // A basename can be useful for review, but cannot establish canonical identity.
      if (!repo && record.kind === "vendored" && record.scope !== "vendor-modules-txt") {
        nameMatches.push({path: record.path, name: basename(record.path), confidence: "medium"});
      }
      const key = repo ? ["repo", repo.toLowerCase()] : ["unresolved", record.declared, ...(record.override ? [record.override] : [])];
      const id = "dependency-" + createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 20);
      if (!nodesById.has(id)) nodesById.set(id, {id, declared: record.declared, repo, upstream,
        ...(hasWorkingTree !== undefined ? {hasWorkingTree} : {})});
      const node = nodesById.get(id);
      if (hasWorkingTree !== undefined) node.hasWorkingTree ||= hasWorkingTree;
      if (upstream && node.upstream !== upstream) {
        if (node.upstream) node.upstreamDisputed = true;
        node.upstream = node.upstreamDisputed ? null : upstream;
      }
      edges.push({...edge, dependencyClass: dependencyClass({...edge, directGit}), to: id, identity, ...(hasWorkingTree !== undefined ? {hasWorkingTree} : {})});
    }
    const nestedGitmodules = skipped.filter(x => x.reason === "nested-gitmodules-not-owner").map(item => {
      const ownerPath = [...links.keys()].filter(path => item.path.startsWith(path + "/"))
        .sort((a,b) => b.length - a.length)[0];
      const owner = ownerPath ? submoduleByPath.get(ownerPath) : null;
      return {path: item.path, reason: item.reason,
        ...(ownerPath ? {ownerPath, ownerRepo: owner?.explicitRepo ?? null, ownerRevision: links.get(ownerPath)} : {})};
    });
    return {schemaVersion: 1, observedManifests: [...observedManifests].sort(compare), ...(nestedGitmodules.length ? {nestedGitmodules} : {}), mapSha256: createHash("sha256").update(JSON.stringify([...mapping]
      .sort(([a], [b]) => compare(a,b)).map(([key, {repo, upstream}]) => [key, repo, upstream ?? null]))).digest("hex"), nodes: [...nodesById.values()].sort((a,b) => compare(a.id,b.id)),
      edges: edges.sort((a,b) => compare(a.sites[0]?.file ?? "", b.sites[0]?.file ?? "") ||
        (a.sites[0]?.line ?? 0) - (b.sites[0]?.line ?? 0) || compare(a.declared,b.declared)), nameMatches, gitlinks: status};
  }
  return {inspect, finish, capsApplied};
}

function conflict(repo, mapped) {
  return Boolean(repo && mapped && mapped.repo.toLowerCase() !== repo.toLowerCase());
}

/** Classify what the declaration says, not what actually runs. */
export function dependencyClass({ kind, scope, versionScheme, version, directGit }) {
  if (kind === "submodule" || kind === "vendored" ||
      (kind === "version_pin" && versionScheme === "upstream-revision")) return "source";
  if (kind === "version_pin" && versionScheme === "node-semver") return "runtime-pin";
  if (kind !== "manifest") return "unknown";
  if (/^(?:optionalDependencies|project\.optional-dependencies\.|setup\.extras_require\.)/.test(scope ?? "")) return "optional";
  if (/^(?:devDependencies|peerDependencies|require-dev|dev-packages|build-system\.requires|dependency-groups\.|(?:.*\.)?(?:dev|build)-dependencies$)/.test(scope ?? "")) return "build-tool";
  if (directGit) return "source";
  if (/^(?:dependencies|require|packages|requirements|project\.dependencies|tool\.poetry\.dependencies|setup\.install_requires)$/.test(scope ?? "")) {
    return typeof version === "string" && /^(?:@\s*)?(?:git\+(?:https?|ssh)|git):/.test(version) ? "source" : "library";
  }
  return "unknown";
}
