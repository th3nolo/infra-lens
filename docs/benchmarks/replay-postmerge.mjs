import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const cli = join(root, "infra-lens/bin/infra-lens.mjs");
const read = file => JSON.parse(readFileSync(file, "utf8"));
const baselinePath = join(root, "docs/benchmarks/real-repository-baseline.json");
const baseline = read(baselinePath);
const revision = repository => baseline.targets.find(row => row.repository === repository).revision;
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "",
};
const git = (repo, args, encoding = "utf8") => execFileSync("git",
  ["--no-replace-objects", "-C", repo, ...args], { encoding, env: gitEnv, timeout: 60_000 });
const run = (args, input) => execFileSync(process.execPath, args,
  { encoding: "utf8", input, timeout: 60_000, maxBuffer: 8 * 1024 * 1024, env: gitEnv });
const cliJson = (...args) => JSON.parse(run([cli, ...args]));
const pin = (checkout, rev) => {
  assert.equal(git(checkout, ["rev-parse", "--verify", rev + "^{commit}"]).trim(), rev);
  return git(checkout, ["rev-parse", rev + "^{tree}"]).trim();
};
function blob(checkout, rev, file) {
  const entry = git(checkout, ["ls-tree", rev, "--", file]).trimEnd();
  const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
  assert.equal(match?.[2], file, "Expected a pinned regular blob: " + file);
  const bytes = git(checkout, ["cat-file", "blob", match[1]], null);
  assert.equal(createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex"), match[1]);
  return { sha: match[1], bytes };
}
function mcp(spec, method, args) {
  const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: method, arguments: args } }) + "\n";
  const response = JSON.parse(run([cli, "mcp", "--read-only", "--spec", spec], input));
  assert.equal(response.id, 1);
  assert.ok(response.result && !response.result.isError, JSON.stringify(response));
  return JSON.parse(response.result.content[0].text);
}

assert.equal(process.argv.length, 3, "Usage: node docs/benchmarks/replay-postmerge.mjs INPUT_DIRECTORY");
const inputs = resolve(process.argv[2]);
const temp = mkdtempSync(join(tmpdir(), "infra-lens-receipts-"));
const results = {};
function graph(name, repository, files, find, line, excerptNeedle) {
  const rev = revision(repository), checkout = join(inputs, name), tree = pin(checkout, rev);
  const folder = join(temp, name);
  const blobs = {};
  for (const file of files) {
    const { sha, bytes } = blob(checkout, rev, file);
    const destination = join(folder, file);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: "wx" });
    blobs[file] = sha;
  }
  const snapshot = join(temp, name + ".json");
  run([cli, "scan", folder, "--include-excerpts", "--out", snapshot]);
  const validator = join(root, ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs");
  const validation = spawnSync(process.execPath, [validator, snapshot, "--strict"],
    { encoding: "utf8", timeout: 60_000, env: gitEnv });
  assert.ifError(validation.error);
  const expectedOdooDiagnostic = "[ERROR] environments.detected: invalid edge citation for pkg-sale-management->pkg-sale.";
  const expectedIssue = name === "odoo" && validation.status === 1 &&
    validation.stdout.split("\n").filter(line => line.includes("[ERROR]")).map(line => line.trim()).join("\n") === expectedOdooDiagnostic;
  assert.ok(validation.status === 0 || expectedIssue, validation.stdout + validation.stderr);
  // Status is tied to the verified inputs above, not a commit inferred from the extracted subset.
  const spec = read(snapshot);
  const edge = spec.environments.detected.edges.find(find);
  assert.ok(edge?.evidence);
  const { from, to, evidence, kind } = edge;
  assert.equal(evidence.line, line);
  const source = readFileSync(join(folder, evidence.file), "utf8").split("\n")[line - 1];
  assert.ok(source.includes(excerptNeedle));
  assert.ok(evidence.excerpt.includes(source.trim()));
  const path = (from, to) => cliJson("path", "--spec", snapshot, "--json", "--from", from, "--to", to);
  const directed = path(from, to);
  assert.ok(directed.found);
  assert.ok([directed, ...directed.alternatives].flatMap(row => row.edges)
    .some(hop => hop.from === from && hop.to === to && hop.evidence?.file === evidence.file && hop.evidence?.line === line));
  assert.deepEqual(mcp(snapshot, "infra_path", { from, to }), directed);
  assert.equal(path(to, from).found, false, "No reverse path expected in this scoped input");
  const impacted = cliJson("blast-radius", "--spec", snapshot, "--json", "--node", to);
  assert.ok(impacted.impactedNodeIds.includes(from));
  assert.deepEqual(mcp(snapshot, "infra_blast_radius", { nodeId: to }), impacted);
  const html = join(temp, name + ".html"), markdown = join(temp, name + ".md");
  run([cli, "build-ui", "--spec", snapshot, "--out", html, "--no-compress"]);
  assert.ok(readFileSync(html, "utf8").includes(evidence.file));
  run([cli, "export-md", "--spec", snapshot, "--out", markdown]);
  results[name] = { repository, revision: rev, tree, blobs, default: "not_run",
    featureEvidence: { scan: "verified", build_or_package_edges: "verified",
      directed_path: "verified", impact: "verified", mcp: "verified",
      strict_evidence: validation.status === 0 ? "verified" : "partial",
      studio: "partial", markdown: "partial" },
    edge: { from, to, kind, file: evidence.file, line, source: edge.source, definitions: edge.definitions,
      buildResolution: edge.buildResolution },
    checks: { strictSpec: validation.status === 0, strictDiagnostic: expectedIssue ? expectedOdooDiagnostic : undefined, pathCliReadOnlyMcp: true, reversePathAbsentInSubset: true,
      impactCliReadOnlyMcp: true, studioHtmlIncludesSourceFile: true,
      markdownIncludesSourceFile: readFileSync(markdown, "utf8").includes(evidence.file) } };
}
try {
  graph("linux", "torvalds/linux", ["arch/x86/Kbuild", "arch/x86/kvm/Makefile",
    "virt/kvm/Makefile.kvm", "virt/kvm/kvm_main.c"],
    edge => edge.source === "virt/kvm/kvm_main.c", 8, "$(KVM)/kvm_main.o");
  assert.equal(results.linux.edge.buildResolution, "declared-default");
  assert.deepEqual(results.linux.edge.definitions, ["arch/x86/kvm/Makefile:6", "virt/kvm/Makefile.kvm:6"]);
  graph("odoo", "odoo/odoo", ["addons/sale_management/__manifest__.py", "addons/sale/__manifest__.py"],
    edge => edge.kind === "odoo-depends" && edge.from === "pkg-sale-management" && edge.to === "pkg-sale", 38, '"sale"');

  const p = "pytorch/pytorch", rev = revision(p), checkout = join(inputs, "pytorch");
  const discovery = cliJson("repo-discover", checkout, "--revision", rev);
  const sample = discovery.submodules.samples.find(row => row.path === "third_party/FP16");
  assert.equal(discovery.tracked, 22342);
  assert.equal(discovery.submodules.count, 34);
  assert.equal(discovery.relationshipsComputed, false);
  assert.equal(sample?.revision, "4dfe081cf6bcd15db339cf2680b9281b8451eeb3");
  const trusted = join(root, "infra-lens/examples/acme-saas.json");
  const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "infra_scan_repo", arguments: { repoPath: checkout, mode: "discover", revision: rev } } }) + "\n";
  const response = JSON.parse(run([cli, "mcp", "--allow-repository", "--spec", trusted], input));
  assert.ok(response.result && !response.result.isError, JSON.stringify(response));
  assert.deepEqual(JSON.parse(response.result.content[0].text), discovery);
  results.pytorch = { repository: p, revision: rev, tree: pin(checkout, rev), tracked: discovery.tracked,
    gitlinks: discovery.submodules.count, sample, cliTrustedMcp: true, relationshipsComputed: false,
    default: "not_run", featureEvidence: { discover: "verified", mcp: "verified" } };

  const catalog = read(join(root, "infra-lens/examples/etcd-catalog.json"));
  for (const entry of catalog.snapshots) {
    assert.equal(entry.revision, revision(entry.repo));
    entry.checkout = join(inputs, entry.checkout);
    pin(entry.checkout, entry.revision);
  }
  const path = join(temp, "etcd-catalog.json");
  writeFileSync(path, JSON.stringify(catalog));
  const resolved = cliJson("go-resolve", "--catalog", path, "--from", "etcd-server");
  assert.deepEqual(resolved.edges.map(edge => edge.importPath).sort(),
    ["go.etcd.io/bbolt", "go.etcd.io/bbolt/errors", "go.etcd.io/raft/v3", "go.etcd.io/raft/v3/raftpb"]);
  assert.equal(resolved.buildSelectionVerified, false);
  assert.equal(resolved.unresolved.length, 97);
  const [from, raft, bbolt] = catalog.snapshots;
  const go = (edgePath, to, file, line, call, defFile, defLine, definition) => {
    const edge = resolved.edges.find(edge => edge.importPath === edgePath);
    assert.equal(edge.from, from.id);
    assert.equal(edge.to, to.id);
    assert.equal(edge.requirement.version, to.version);
    assert.equal(edge.package.revision, to.revision);
    assert.ok(edge.imports.some(observation => observation.file === file));
    const cite = (entry, file, line, token) => {
      const { sha, bytes } = blob(entry.checkout, entry.revision, file);
      assert.ok(bytes.toString("utf8").split("\n")[line - 1].includes(token));
      return { repository: entry.repo, revision: entry.revision, file, line, blob: sha };
    };
    return { package: edgePath, declaredVersion: to.version,
      caller: cite(from, file, line, call), definition: cite(to, defFile, defLine, definition),
      staticCallSpotCheckOutsideResolver: true };
  };
  results.etcd = { repository: from.repo, revision: from.revision, tree: pin(from.checkout, from.revision),
    default: "not_run", featureEvidence: { cross_repo: "partial" },
    resolvedPackages: resolved.edges.length, unresolvedPaths: resolved.unresolved.length, buildSelectionVerified: false,
    examples: [go("go.etcd.io/raft/v3", raft, "server/etcdserver/bootstrap.go", 542, "raft.StartNode(", "node.go", 271, "func StartNode("),
      go("go.etcd.io/bbolt", bbolt, "server/storage/backend/backend.go", 203, "bolt.Open(", "db.go", 178, "func Open(")] };

  console.log(JSON.stringify({ schemaVersion: 1,
    scannerRevision: git(root, ["rev-parse", "HEAD"]).trim(),
    baselineSha256: createHash("sha256").update(readFileSync(baselinePath)).digest("hex"),
    results }, null, 2));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
