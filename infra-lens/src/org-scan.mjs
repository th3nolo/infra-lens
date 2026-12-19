import { dependencyClass } from "./dependency-evidence.mjs";
import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { autoLayoutView } from "./layout.mjs";
import { scanRepository } from "./scanner.mjs";

const canonical = value => typeof value === "string" && /^[\w.-]+\/[\w.-]+$/.test(value) &&
  !value.split("/").some(part => part === "." || part === "..") ? value.toLowerCase() : null;
const isCommit = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const key = (from, to, kind) => JSON.stringify([from, to, kind]);
const position = site => site.line == null ? site.file : site.file + ":" + site.line;

function localGit(path, args, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args], {
    cwd: path, input, timeout: 30_000, maxBuffer: 128 * 1024 * 1024, windowsHide: true,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    env: { ...env, GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
}

function assertRoot(path) {
  const result = localGit(path, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
  if (result.toString().replace(/\r/g, "") !== "true\n\n") throw Error("Checkout is not a Git working-tree root.");
}

function verifySites(path, commit, edges) {
  const needed = new Map();
  for (const edge of edges) {
    for (const site of edge.sites) {
      const row = needed.get(site.file) ?? { sites: [], pins: [] };
      row.sites.push(site);
      needed.set(site.file, row);
    }
    if (edge.kind === "submodule" && edge.revision) {
      const row = needed.get(edge.path) ?? { sites: [], pins: [] };
      row.pins.push(edge.revision);
      needed.set(edge.path, row);
    }
  }
  if (!needed.size) return;

  const tree = localGit(path, ["ls-tree", "-trz", "--full-tree", commit]);
  const objects = new Map();
  for (let offset = 0; offset < tree.length;) {
    const end = tree.indexOf(0, offset);
    const tab = tree.indexOf(9, offset);
    if (end < 0 || tab < 0 || tab >= end) throw Error("Incomplete pinned Git tree.");
    const nameBytes = tree.subarray(tab + 1, end);
    const file = isUtf8(nameBytes) ? nameBytes.toString() : null;
    if (needed.has(file)) {
      const [mode, , oid] = tree.toString("ascii", offset, tab).split(" ");
      objects.set(file, { mode, oid });
    }
    offset = end + 1;
  }

  const byOid = new Map();
  for (const [file, { sites, pins }] of needed) {
    const object = objects.get(file);
    if (!object || (pins.length && (object.mode !== "160000" || pins.some(pin => object.oid !== pin)))) {
      throw Error("No matching pinned Git object for dependency evidence: " + file);
    }
    if (object.mode === "040000" && sites.every(site => site.kind === "directory" && site.line == null && site.text === file)) continue;
    if (!sites.length) continue;
    if (!["100644", "100755"].includes(object.mode)) throw Error("Expected a regular source blob for dependency evidence: " + file);
    const witnesses = byOid.get(object.oid) ?? [];
    witnesses.push(...sites);
    byOid.set(object.oid, witnesses);
  }

  // Resolve all witness lines from immutable Git blobs, not from working paths.
  const oids = [...byOid.keys()];
  for (let start = 0; start < oids.length; start += 16) {
    const batch = oids.slice(start, start + 16);
    const contents = localGit(path, ["cat-file", "--batch"], batch.join("\n") + "\n");
    let offset = 0;
    for (const oid of batch) {
      const headerEnd = contents.indexOf(10, offset);
      const [id, type, sizeText] = contents.toString("ascii", offset, headerEnd).split(" ");
      const size = Number(sizeText), end = headerEnd + 1 + size;
      if (headerEnd < 0 || id !== oid || type !== "blob" || !Number.isSafeInteger(size) ||
          size < 0 || end >= contents.length || contents[end] !== 10) throw Error("Cannot read pinned dependency evidence blob.");
      const bytes = contents.subarray(headerEnd + 1, end);
      if (!isUtf8(bytes)) throw Error("Pinned dependency evidence is not UTF-8.");
      const lines = bytes.toString().split(/\r?\n/);
      for (const { file, line, text } of byOid.get(oid)) {
        if (!Number.isSafeInteger(line) || line < 1 || typeof text !== "string" || !text || lines[line - 1] !== text) {
          throw Error("Dependency evidence does not match pinned Git bytes: " + file + ":" + line);
        }
      }
      offset = end + 1;
    }
    if (offset !== contents.length) throw Error("Trailing data in pinned dependency evidence batch.");
  }
}

// Ownership comes from the pinned tree, never the working filesystem.
function readManifest(path, commit, file) {
  const row = localGit(path, ["ls-tree", commit, "--", ":(literal)" + file]).toString();
  const oid = /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t/.exec(row)?.[1];
  if (!oid || Number(localGit(path, ["cat-file", "-s", oid])) > 2 * 1024 * 1024) return null;
  const bytes = localGit(path, ["cat-file", "blob", oid]);
  return isUtf8(bytes) ? { oid, document: bytes.toString() } : null;
}

// A historical source import is not a live dependency or an architecture edge.
function gccVendoringProvenance(scanned, entries, baseDir) {
  const gcc = scanned.get("gcc-mirror/gcc");
  if (!gcc) return [];
  const read = (row, file) => {
    try { return readManifest(row.checkoutPath, row.repo.commitSha, file); }
    catch { return null; } // Missing local Git objects never trigger a fetch.
  };
  const readmeFile = "libsanitizer/README.gcc";
  const mergeFile = "libsanitizer/MERGE";
  const readme = read(gcc, readmeFile);
  const merge = read(gcc, mergeFile);
  if (!readme || !merge) return [];
  const lines = readme.document.split(/\r?\n/);
  const urlDeclaration = "https://github.com/llvm/llvm-project in the following directories:";
  const origin = lines.indexOf(urlDeclaration);
  if (origin < 0 || lines.lastIndexOf(urlDeclaration) !== origin) return [];
  const importedPaths = [];
  for (let i = origin + 1; /^[ \t]+compiler-rt\/\S+$/.test(lines[i] ?? ""); i++) {
    if (lines[i].trim() === "compiler-rt/lib/asan") importedPaths.push(i);
  }
  if (importedPaths.length !== 1) return [];
  const [subtree] = importedPaths;
  const upstreamRevision = merge.document.split(/\r?\n/, 1)[0];
  if (!isCommit(upstreamRevision)) return [];

  const from = gcc.repo.id;
  const to = "llvm/llvm-project";
  const entry = entries.find(candidate => candidate.id === to);
  let llvm = scanned.get(to);
  // The import only needs a committed upstream blob, not a repository-wide
  // scan. A failed graph scan must not admit this checkout as a joined node.
  if (!llvm && entry) {
    try {
      const checkoutPath = realpathSync(resolve(baseDir, entry.path));
      assertRoot(checkoutPath);
      if (checkoutPath === gcc.checkoutPath) throw Error("Source and upstream must differ.");
      const commitSha = localGit(checkoutPath, ["rev-parse", "--verify", "HEAD^{commit}"]).toString().trim();
      if (!isCommit(commitSha) || (entry.revision && entry.revision !== commitSha)) {
        throw Error("Upstream checkout differs from the requested revision.");
      }
      llvm = { checkoutPath, repo: { commitSha } };
    } catch { /* Keep recorded provenance without claiming an upstream witness. */ }
  }
  const cite = (file, line, text, blob) => ({ repo: from, revision: gcc.repo.commitSha, file, line, text, blob });
  const sourceFile = "libsanitizer/asan/asan_rtl.cpp";
  const upstreamFile = "compiler-rt/lib/asan/asan_rtl.cpp";
  const contentWitness = { status: entry ? "upstream-checkout-unverified" : "upstream-not-scanned" };
  if (llvm) {
    contentWitness.observedUpstreamRevision = llvm.repo.commitSha;
    if (llvm.repo.commitSha !== upstreamRevision) {
      contentWitness.status = "revision-mismatch";
    } else {
      const source = read(gcc, sourceFile);
      const target = read(llvm, upstreamFile);
      if (!source || !target) contentWitness.status = "blob-unavailable";
      else {
        contentWitness.status = source.oid === target.oid ? "matching-blob" : "different-blob";
        contentWitness.source = { repo: from, revision: gcc.repo.commitSha, file: sourceFile, blob: source.oid };
        contentWitness.upstream = { repo: to, revision: upstreamRevision, file: upstreamFile, blob: target.oid };
      }
    }
  }
  return [{ from, to, kind: "vendoring-provenance", fromPath: "libsanitizer", toPath: "compiler-rt",
    sourceRevision: gcc.repo.commitSha, upstreamRevision, contentWitness,
    sites: [cite(readmeFile, origin + 1, lines[origin], readme.oid),
      cite(readmeFile, subtree + 1, lines[subtree], readme.oid), cite(mergeFile, 1, upstreamRevision, merge.oid)] }];
}

function readPublisher(path, commit, repo, file, ecosystem, manifest = readManifest(path, commit, file)) {
  if (!manifest) return null;
  const { oid, document } = manifest;
  if (ecosystem !== "go") {
    const source = staticPublisher(document, ecosystem);
    return source ? { repo, file, ecosystem, revision: commit, blob: oid, ...source } : null;
  }
  const rows = document.split(/\r?\n/);
  const directives = rows.map((text, i) => ({ text, line: i + 1 }))
    .filter(({ text }) => /^\s*module\b/.test(text));
  if (directives.length !== 1) return null;
  const source = directives[0];
  const name = /^\s*module[ \t]+([a-zA-Z0-9.-]+\.[a-zA-Z0-9.-]+\/[a-zA-Z0-9_./~-]+)(?:[ \t]+\/\/.*)?[ \t]*$/.exec(source.text)?.[1];
  return name ? { name, repo, file, ecosystem, revision: commit, blob: oid, ...source } : null;
}


// Support the common literal and trailing /* or /** workspace selectors.
// Unknown selector syntax (especially exclusions) is not ownership evidence.
function workspaceSelectors(document) {
  let object;
  try { object = JSON.parse(document); } catch { return []; }
  const entries = npmFields(document, new Set(["workspaces"]));
  if (!entries?.has("workspaces")) return [];
  const raw = object?.workspaces;
  const selectors = Array.isArray(raw) ? raw : raw?.packages;
  if (!Array.isArray(selectors)) return [];
  const patterns = [];
  for (const pattern of selectors) {
    if (typeof pattern !== "string") return [];
    const segments = pattern.replace(/^\.\//, "").replace(/\/$/, "").split("/");
    const last = segments.at(-1);
    const wildcard = last === "*" || last === "**" ? segments.pop() : null;
    if (!segments.length || segments.some(part => !/^[\w@.-]+$/.test(part) || part === "." || part === "..")) return [];
    patterns.push({ folder: segments.join("/"), wildcard });
  }
  return patterns;
}

function workspacePublishers(path, commit, repo, root) {
  const selectors = root ? workspaceSelectors(root.document) : [];
  if (!selectors.length) return [];
  const tree = localGit(path, ["ls-tree", "-rz", "--name-only", "--full-tree", commit]);
  const files = isUtf8(tree) ? tree.toString().split("\0") : [];
  return files.flatMap(file => {
    if (file === "package.json" || !file.endsWith("/package.json")) return [];
    const folder = file.slice(0, -"/package.json".length);
    const exact = selectors.some(selector => !selector.wildcard && selector.folder === folder);
    const incidental = /(?:^|\/)(?:node_modules|vendor|vendors|third_party|third-party|examples?|samples?|fixtures?|testdata)(?:\/|$)/i;
    if (incidental.test(folder) || (!exact && !selectors.some(({ folder: prefix, wildcard }) => {
      if (!wildcard || !folder.startsWith(prefix + "/")) return false;
      return wildcard === "**" || !folder.slice(prefix.length + 1).includes("/");
    }))) return [];
    const publisher = readPublisher(path, commit, repo, file, "npm");
    return publisher ? [{ ...publisher, workspace: { file: "package.json", blob: root.oid } }] : [];
  });
}

function npmFields(document, keys) {
  const fields = new Map();
  let depth = 0;
  for (const m of document.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g)) {
    if ("{[".includes(m[0])) depth++;
    else if ("}]".includes(m[0])) depth--;
    else if (depth === 1 && /^\s*:/.test(document.slice(m.index + m[0].length))) {
      const key = JSON.parse(m[0]);
      if (!keys.has(key)) continue;
      if (fields.has(key)) return null;
      fields.set(key, m);
    }
  }
  return fields;
}

function staticPublisher(document, ecosystem) {
  const rows = document.split(/\r?\n/);
  if (ecosystem === "npm") {
    let object;
    try { object = JSON.parse(document); } catch { return null; }
    if (object?.private !== undefined && object.private !== false) return null;
    if (typeof object?.name !== "string" || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(object.name)) return null;
    const key = npmFields(document, new Set(["name", "private"]))?.get("name");
    const line = key && /^[ \t]*:[ \t]*"/.test(document.slice(key.index + key[0].length))
      ? document.slice(0, key.index).split("\n").length : null;
    return line ? { name: object.name, line, text: rows[line - 1] } : null;
  }
  if (/["']{3}/.test(document)) return null;
  const table = ecosystem === "cargo" ? /^\s*\[\s*package\s*\]\s*(?:#.*)?$/ : /^\s*\[\s*project\s*\]\s*(?:#.*)?$/;
  let active = false, found = false, source;
  for (const [i, text] of rows.entries()) {
    if (/^\s*\[/.test(text)) {
      active = table.test(text);
      if (active && found) return null;
      if (active) found = true;
    }
    if (!active || !/^\s*(?:name\b|["']name["'])/.test(text)) continue;
    const name = /^\s*name\s*=\s*(?:"([a-zA-Z0-9][\w.-]*)"|'([a-zA-Z0-9][\w.-]*)')\s*(?:#.*)?$/.exec(text);
    if (!name || source) return null;
    source = { name: name[1] ?? name[2], text, line: i + 1 };
  }
  return source ?? null;
}

function publisherKey(ecosystem, name) {
  return ecosystem + ":" + (ecosystem === "python" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name);
}

function eligibleEcosystem(edge) {
  if (edge.kind !== "manifest" || edge.override || edge.identity?.reason !== "no-supported-canonical-identity" || !edge.sites?.length) return null;
  const filesAre = pattern => edge.sites.every(site => pattern.test(site.file));
  if (edge.scope === "require" && filesAre(/(?:^|\/)go\.mod$/)) return "go";
  if (filesAre(/(?:^|\/)package\.json$/) && /^[0-9v~^<>=*x .|+-]+$/.test(edge.version ?? "")) return "npm";
  if (filesAre(/(?:^|\/)Cargo\.toml$/) && /^[0-9~^<>=* .,+-]+$/.test(edge.version ?? "") &&
      edge.sites.every(site => /^\s*[\w-]+\s*=\s*["']/.test(site.text))) return "cargo";
  if (filesAre(/(?:^|\/)(?:pyproject\.toml|requirements[^/]*\.txt|requirements\/[^/]+\.txt)$/) &&
      (!edge.version || /^[<>=!~0-9*., +_-]+$/.test(edge.version))) return "python";
  return null;
}


function parseInventory(inventory) {
  if (inventory?.version !== 1 || !Array.isArray(inventory.repositories) || !inventory.repositories.length ||
      (inventory.organization !== undefined && (typeof inventory.organization !== "string" || !inventory.organization.trim()))) {
    throw Error("Expected a version 1 inventory with a non-empty repositories array.");
  }
  const ids = new Set();
  return inventory.repositories.map(entry => {
    const id = canonical(entry?.repo);
    if (!id || typeof entry.checkout !== "string" || !entry.checkout.trim() ||
        (entry.revision !== undefined && !isCommit(entry.revision))) {
      throw Error("Each inventory row needs an owner/name repo, checkout path and optional full commit ID.");
    }
    if (ids.has(id)) throw Error("Duplicate repository identity: " + id);
    ids.add(id);
    return { id, path: entry.checkout, revision: entry.revision };
  }).sort((a, b) => compare(a.id, b.id));
}

function projection(org, includeNonArchitecture) {
  const repos = org.repos;
  const ids = new Map(repos.map((repo, index) => [repo.id, "org_repo_" + index]));
  // The topology intentionally shows the joined graph, not hundreds of unresolved
  // or external names. External evidence stays visible in the Studio ledger.
  const edges = org.edges.filter(edge => edge.joined).flatMap(edge => {
    const sites = edge.sites.filter(site => site.identityVerified && (includeNonArchitecture ||
      site.dependencyClass === "library" || site.dependencyClass === "source"));
    if (!sites.length) return [];
    const hasLine = site => Number.isSafeInteger(site.line) && site.line > 0;
    // A repository-wide edge should prefer its root manifest to a benchmark
    // or example module when both are eligible. All sites stay in the ledger.
    const rootLine = edge.kind === "manifest" && sites.find(site => hasLine(site) && !site.file.includes("/"));
    const citedLine = rootLine || sites.find(hasLine);
    const first = citedLine ?? sites[0];
    return [{
      dependencyClasses: [...new Set(sites.map(site => site.dependencyClass))].sort(compare),
      from: ids.get(edge.from), to: ids.get(edge.to), kind: edge.kind,
      label: edge.kind + (first ? " · " + position(first) : ""),
      ...(citedLine ? { file: position(citedLine), evidence: {
        file: citedLine.file, line: citedLine.line, excerpt: citedLine.text,
        revision: citedLine.revision, repo: edge.from, kind: edge.kind,
        ...(citedLine.identity?.publisher ? { publisher: citedLine.identity.publisher } : {}),
      } } : first ? { evidence: { kind: "directory", file: first.file, revision: first.revision },
        reason: "Pinned directory witness. No source line or runtime relationship was evaluated." } : {}),
    }];
  });
  const nodes = repos.map(repo => ({
    id: ids.get(repo.id), repo: repo.id, label: repo.id, sub: repo.commitSha.slice(0, 12),
    badge: "PINNED", role: "Scanned repository", notes: repo.id + " @ " + repo.commitSha,
    status: "ok",
  }));
  return autoLayoutView({
    name: "Joined repository dependencies", shortName: "Repositories", level: "L2",
    bannerTone: "warning",
    bannerText: "Static declarations only. A destination checkout does not prove that its commit satisfies a dependency pin.",
    viewBox: "0 0 1200 560", nodes, edges, zones: [],
  }, { force: true });
}

function summarizeUnmatched(unmatched, edges, inventoryIds) {
  const grouped = new Map();
  const candidates = [];
  let failedScans = 0, inventoryCandidates = 0, unknownDestination = 0, otherRows = 0;
  for (const [index, row] of unmatched.entries()) {
    const evidenceReason = row.evidenceReason ?? null;
    const key = JSON.stringify([row.reason, evidenceReason]);
    const bucket = grouped.get(key) ?? { reason: row.reason, evidenceReason, count: 0 };
    bucket.count++;
    grouped.set(key, bucket);
    if (row.reason === "scan-failed") { failedScans++; continue; }
    if (row.reason !== "unresolved-destination") { otherRows++; continue; }
    // Only cite inventory destinations supported by independent manifest evidence.
    const publishers = [...new Set((row.publishers ?? []).map(p => canonical(p.repo)).filter(id => inventoryIds.has(id)))];
    if (!publishers.length) { unknownDestination++; continue; }
    inventoryCandidates++;
    if (candidates.length < 50) candidates.push({ index, from: row.from, declared: row.declared, publishers });
  }
  const external = { edges: 0, sites: 0 }, inventoryNotScanned = { edges: 0, sites: 0 };
  for (const edge of edges) {
    if (edge.inSet) continue;
    const bucket = inventoryIds.has(edge.to) ? inventoryNotScanned : external;
    bucket.edges++;
    bucket.sites += edge.sites.length;
  }
  return {
    version: 1, total: unmatched.length,
    byReason: [...grouped.values()].sort((a, b) => compare(a.reason, b.reason) ||
      compare(a.evidenceReason ?? "", b.evidenceReason ?? "")),
    failedScans, inventoryCandidates, unknownDestination, otherRows, candidates,
    omittedCandidates: inventoryCandidates - candidates.length,
    external, inventoryNotScanned,
  };
}

export function formatUnmatchedSummary(summary) {
  return [
    `infra-lens: unmatched rows: ${summary.total}`,
    ...summary.byReason.map(row => `  ${row.reason} / ${row.evidenceReason ?? "no evidence reason"}: ${row.count}`),
    `  failed scans: ${summary.failedScans}`,
    `  unresolved with inventory publisher evidence: ${summary.inventoryCandidates}`,
    `  unresolved with unknown destination: ${summary.unknownDestination}`,
    `  other unmatched rows: ${summary.otherRows}`,
    `  known external destinations: ${summary.external.edges} edges / ${summary.external.sites} sites`,
    `  known inventory destinations not scanned: ${summary.inventoryNotScanned.edges} edges / ${summary.inventoryNotScanned.sites} sites`,
  ].join("\n") + "\n";
}

/** Scan host-authorized local checkouts and join only exact canonical repository IDs. */
export function scanOrganization(inventory, baseDir, { scan = scanRepository, includeNonArchitecture = false } = {}) {
  const entries = parseInventory(inventory);
  const scanned = new Map();
  const unmatched = [];
  const organization = inventory.organization ?? "Repository inventory";
  const checkoutPaths = new Set();
  for (const entry of entries) {
    try {
      const path = realpathSync(resolve(baseDir, entry.path));
      if (checkoutPaths.has(path)) throw Error("Checkout was already scanned under a different repository ID.");
      assertRoot(path);
      const spec = scan(path, entry.id, organization, {
        includeDependencies: true, dependencyMap: inventory.dependencyMap,
      });
      const { commitSha, scannedAt } = spec.scanMeta ?? {};
      if (!isCommit(commitSha) || (entry.revision && commitSha !== entry.revision)) {
        throw Error("Analyzed files do not match the requested Git revision.");
      }
      if (!spec.dependencies || !Array.isArray(spec.dependencies.edges) || !Array.isArray(spec.dependencies.nodes)) {
        throw Error("Dependency evidence unavailable.");
      }
      verifySites(path, commitSha, spec.dependencies.edges);
      if (localGit(path, ["rev-parse", "--verify", "HEAD^{commit}"]).toString().trim() !== commitSha) {
        throw Error("Checkout HEAD changed or differs from the scanned revision.");
      }
      // Go, Cargo and Python retain root-only ownership. npm members must be
      // named by the root workspace; a nested manifest alone proves nothing.
      const npmRoot = readManifest(path, commitSha, "package.json");
      const published = [["go.mod", "go"], ["Cargo.toml", "cargo"], ["pyproject.toml", "python"]]
        .map(([file, ecosystem]) => readPublisher(path, commitSha, entry.id, file, ecosystem))
        .concat(readPublisher(path, commitSha, entry.id, "package.json", "npm", npmRoot),
          workspacePublishers(path, commitSha, entry.id, npmRoot)).filter(Boolean);
      checkoutPaths.add(path);
      const capsApplied = spec.scanMeta.config?.limits?.capsApplied;
      const repo = { id: entry.id, path: entry.path, commitSha, scannedAt,
        observedManifests: spec.dependencies.observedManifests ?? [], ...(capsApplied?.length ? { capsApplied } : {}) };
      scanned.set(entry.id, { published, checkoutPath: path, repo, deps: spec.dependencies });
    } catch (error) {
      unmatched.push({ from: entry.id, reason: "scan-failed", detail: error.message });
    }
  }

  const publishers = new Map();
  for (const { published } of scanned.values()) for (const publisher of published) {
    const key = publisherKey(publisher.ecosystem, publisher.name);
    const candidates = publishers.get(key) ?? [];
    candidates.push(publisher);
    publishers.set(key, candidates);
  }

  const edgesByKey = new Map();
  for (const { repo, deps } of scanned.values()) {
    const nodes = new Map(deps.nodes.map(node => [node.id, node]));
    for (const edge of deps.edges) {
      const node = nodes.get(edge.to);
      // Older scan receipts may name a destination without a pin for verifySites to check.
      const unverifiedSubmodule = edge.kind === "submodule" && !isCommit(edge.revision);
      const configured = unverifiedSubmodule ? null : canonical(node?.repo);
      const ecosystem = !configured && eligibleEcosystem(edge);
      const candidates = ecosystem ? publishers.get(publisherKey(ecosystem, edge.declared)) ?? [] : [];
      const publisher = candidates.length === 1 ? candidates[0] : null;
      const to = configured ?? publisher?.repo;
      const identity = publisher ? {
        source: "publisher-manifest", confidence: "declared", match: "exact", publisher,
      } : edge.identity;
      const constraints = {
        ...(edge.scope === "vendor-modules-txt" ? { explicit: edge.explicit } : {}),
        ...(edge.vendorReplacements?.length ? { vendorReplacements: edge.vendorReplacements } : {}),
        ...(edge.override ? { override: edge.override } : {}),
        ...(edge.exclusions?.length ? { exclusions: edge.exclusions } : {}),
        ...(edge.originRepo ? { originRepo: edge.originRepo } : {}),
        ...Object.fromEntries(["url", "ref", "tag", "rev", "packageName", "egg", "eggMismatch"]
          .filter(field => Object.hasOwn(edge, field)).map(field => [field, edge[field]])),
      };
      // Runtime requirements identify a runtime/version, not its source checkout.
      // The conventional Node repository mapping remains useful as raw context.
      const hasIdentitySource = typeof identity?.source === "string" && identity.source !== "unresolved";
      const conventionalRuntimePin = edge.kind === "version_pin" && edge.versionScheme === "node-semver" &&
        identity?.source === "operator-map";
      const identityVerified = Boolean(to) && edge.identity_ok !== false &&
        (edge.identity_ok === true || (hasIdentitySource && !conventionalRuntimePin));
      const sites = (edge.sites ?? []).map(site => ({
        ...site, dependencyClass: edge.dependencyClass ?? dependencyClass(edge), scope: edge.scope, revision: repo.commitSha, declared: edge.declared, version: edge.version,
        versionScheme: edge.versionScheme, pin: edge.revision, path: edge.path,
        branch: edge.branch, hasWorkingTree: edge.hasWorkingTree, identity, identityVerified, ...constraints,
      }));
      if (!to) {
        unmatched.push({ from: repo.id, kind: edge.kind, declared: edge.declared,
          dependencyClass: edge.dependencyClass ?? dependencyClass(edge),
          reason: "unresolved-destination", evidenceReason: candidates.length > 1 ? "ambiguous-publisher-manifest"
            : edge.identity?.reason ?? (unverifiedSubmodule ? "submodule-gitlink-unverified" : undefined),
          ...(candidates.length > 1 ? { publishers: candidates } : {}),
          path: edge.path, pin: edge.revision, sites, ...constraints });
        continue;
      }
      const edgeKey = key(repo.id, to, edge.kind);
      let joined = edgesByKey.get(edgeKey);
      if (!joined) {
        joined = { from: repo.id, to, kind: edge.kind, sites: [],
          inSet: scanned.has(to), upstream: canonical(node?.upstream), match: "exact" };
        edgesByKey.set(edgeKey, joined);
      }
      // Identity relation and declaration pin are retained per site. Joining
      // never conflates an upstream with a fork or a revision with the scanned HEAD.
      joined.sites.push(...sites);
      if (joined.upstream !== canonical(node?.upstream)) joined.upstream = null;
    }
  }
  const edges = [...edgesByKey.values()].sort((a, b) => compare(key(a.from, a.to, a.kind), key(b.from, b.to, b.kind)));
  for (const edge of edges) {
    edge.dependencyClasses = [...new Set(edge.sites.map(site => site.dependencyClass))].sort(compare);
    // Keep checkout membership distinct from a verified cross-repo join.
    edge.joinStatus = edge.from === edge.to ? "self" : !edge.inSet ? "destination-not-scanned" :
      edge.sites.some(site => site.identityVerified) ? "joined" : "identity-unverified";
    edge.joined = edge.joinStatus === "joined";
    edge.dependencyClass = edge.dependencyClasses.length === 1 ? edge.dependencyClasses[0] : "mixed";
    const matches = new Set(edge.sites.map(site => site.identity?.match).filter(Boolean));
    if (matches.size === 1) edge.match = [...matches][0];
  }
  const repos = [...scanned.values()].map(row => row.repo);
  const unmatchedSummary = summarizeUnmatched(unmatched, edges, new Set(entries.map(entry => entry.id)));
  const org = { repos, edges, unmatched, unmatchedSummary, vendoringProvenance: gccVendoringProvenance(scanned, entries, baseDir) };
  return {
    readOnly: true, schemaVersion: "2.3.0", specVersion: "2.3", locale: "en", org,
    project: {
      id: "organization-dependencies", name: organization, org: organization,
      subtitle: "Static declarations across local repository checkouts",
      repos: repos.map(repo => ({ name: repo.id, head: repo.commitSha })),
    },
    defaultEnv: "organization", defaultNode: repos.length ? "org_repo_0" : undefined, flowLabels: { all: "All" },
    environments: { organization: projection(org, includeNonArchitecture) }, findings: [], checklist: [],
  };
}
