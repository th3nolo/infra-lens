import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertBlob, cases, git, offline, verifyRepo } from "./sources.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/check.mjs INPUT_DIRECTORY");
const inputs = resolve(process.argv[2]);
const root = fileURLToPath(new URL("../..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "infra-lens-golden-"));
const cli = join(root, "infra-lens/bin/infra-lens.mjs");
const validator = join(root, ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs");
const run = (args, input) => execFileSync(process.execPath, args, {
  env: offline, timeout: 60000, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, input,
});
const json = (...args) => JSON.parse(run([cli, ...args]));
const lines = bytes => bytes.toString("utf8").split(/\r?\n/);
function mcp(spec, name, args) {
  const input = JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params: {name, arguments: args}});
  const response = JSON.parse(run([cli, "mcp", "--read-only", "--spec", spec], input + "\n"));
  assert.equal(response.id, 1);
  assert.ok(response.result && !response.result.isError, JSON.stringify(response));
  return JSON.parse(response.result.content[0].text);
}

function checkedSlice(row) {
  const input = join(inputs, row.id);
  for (const [file, hash] of Object.entries(row.blobs)) {
    const bytes = readFileSync(join(input, file));
    assertBlob(bytes, hash, file);
    assert.throws(() => assertBlob(Buffer.concat([bytes, Buffer.from("\n")]), hash, file));
  }
  return input;
}

function graph(row) {
  const input = checkedSlice(row);
  const spec = join(dir, row.id + ".json");
  run([cli, "scan", input, "--include-excerpts", "--out", spec]);
  run([validator, spec, "--strict"]);
  const { from, to, kind, file, line, source, buildResolution, definitions } = row.edge;
  const snapshot = JSON.parse(readFileSync(spec, "utf8"));
  const edge = snapshot.environments.detected.edges.find(e =>
    e.from === from && e.to === to && e.kind === kind && e.source === source && e.evidence?.file === file && e.evidence.line === line);
  assert.ok(edge, row.id + " required cited edge missing");
  const sourceLine = lines(readFileSync(join(input, file)))[line - 1];
  assert.ok(sourceLine.includes(row.snippet) && edge.evidence.excerpt.includes(sourceLine.trim()));
  if (buildResolution) assert.equal(edge.buildResolution, buildResolution);
  if (definitions) assert.deepEqual(edge.definitions, definitions);
  const path = (a, b) => json("path", "--json", "--spec", spec, "--from", a, "--to", b);
  const positive = path(from, to);
  assert.ok(positive.found);
  assert.ok([positive, ...positive.alternatives].flatMap(p => p.edges)
    .some(h => h.from === from && h.to === to && h.evidence?.file === file && h.evidence.line === line));
  assert.deepEqual(mcp(spec, "infra_path", {from, to}), positive);
  const reverse = path(to, from);
  assert.equal(reverse.found, false, "An incoming dependency is not an outgoing path");
  assert.deepEqual(mcp(spec, "infra_path", {from: to, to: from}), reverse);
  const impacted = json("blast-radius", "--json", "--spec", spec, "--node", to);
  assert.ok(impacted.impactedNodeIds.includes(from));
  assert.deepEqual(mcp(spec, "infra_blast_radius", {nodeId: to}), impacted);
  console.log(row.id + ": strict evidence, path direction and impact matched CLI/read-only MCP");
}

function llvm() {
  const row = cases.native;
  const input = checkedSlice(row);
  const spec = join(dir, row.id + ".json");
  run([cli, "scan", input, "--out", spec]);
  run([validator, spec, "--strict"]);
  const { project, evidence } = JSON.parse(readFileSync(spec, "utf8"));
  const { ownership, vendor, workflow, compose, line } = row.assertions;
  assert.equal(project.kind, "library", "CI-only Compose must not classify LLVM as a deployed service");
  assert.equal(evidence.deployManifest, false);
  assert.ok(project.coverage.analyzed.includes(ownership), "libc++ belongs to LLVM");
  assert.ok(!project.coverage.analyzed.includes(vendor), "third-party code is not LLVM product code");
  assert.ok(project.coverage.skipped.some(item => item.path === vendor && item.reason === "vendored"));
  assert.deepEqual(evidence.ciComposeBuilders, [{file: workflow, line, compose}]);
  console.log("llvm-ci: runtime ownership, vendor exclusion and CI-only Compose preserved");
}

function go() {
  const snapshots = cases.go.repos.map(({ tree, ...repo }) => ({ ...repo, checkout: join(inputs, repo.checkout) }));
  for (const entry of cases.go.repos) verifyRepo(join(inputs, entry.checkout), entry);
  const catalog = join(dir, "go-catalog.json");
  function resolveGo(entries, importPath) {
    writeFileSync(catalog, JSON.stringify({version: 1, snapshots: entries}));
    return json("go-resolve", "--catalog", catalog, "--from", "etcd-server",
      ...(importPath ? ["--import", importPath] : []));
  }
  const result = resolveGo(snapshots);
  assert.equal(result.buildSelectionVerified, false);
  assert.deepEqual(result.edges.map(edge => edge.importPath).sort(), cases.go.imports);
  assert.equal(result.unresolved.length, 97);
  for (const witness of cases.go.witnesses) {
    const edge = result.edges.find(e => e.importPath === witness.package);
    const target = snapshots.find(s => s.repo === witness.definition.repository);
    assert.equal(edge.from, "etcd-server");
    assert.equal(edge.to, target.id);
    assert.equal(edge.kind, "go-import-at-declared-version");
    assert.equal(edge.crossRepository, true);
    assert.equal(edge.requirement.version, witness.declaredVersion);
    assert.equal(edge.package.revision, target.revision);
    assert.ok(edge.imports.some(row => row.file === witness.caller.file));
    for (const evidence of [witness.caller, witness.definition]) {
      const repo = snapshots.find(s => s.repo === evidence.repository);
      assert.equal(repo.revision, evidence.revision);
      const bytes = git(repo.checkout, "show", evidence.revision + ":" + evidence.file);
      assertBlob(bytes, evidence.blob, evidence.file);
      assert.ok(lines(bytes)[evidence.line - 1].includes(evidence.token));
    }
    const missing = resolveGo(snapshots.filter(s => s.id !== target.id), witness.package);
    assert.deepEqual(missing.edges, []);
    assert.ok(missing.unresolved.some(row => row.importPath === witness.package && row.reason === "missing-pinned-version"));
  }
  console.log("etcd: four versioned import edges; two token spot checks; missing pins stay unresolved");
}

try {
  for (const row of cases.graphs) graph(row);
  llvm();
  go();
} finally {
  rmSync(dir, {recursive: true, force: true});
}
