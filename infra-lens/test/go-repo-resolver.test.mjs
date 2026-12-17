import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
function git(dir, ...args) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-C", dir, ...args],
    { env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).trim();
}
function write(base, path, data) {
  const file = join(base, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}
function repo(base, id, files, { version, moduleDir } = {}) {
  const root = join(base, id);
  mkdirSync(root);
  git(root, "init", "-q");
  git(root, "remote", "add", "origin", `https://github.com/org/${id}.git`);
  for (const [file, content] of Object.entries(files)) write(root, file, content);
  git(root, "add", ".");
  git(root, "commit", "-qm", "fixture");
  if (version) git(root, "tag", "-a", moduleDir ? moduleDir + "/" + version : version, "-m", "release");
  return { id, repo: `org/${id}`, checkout: id, revision: git(root, "rev-parse", "HEAD"), version, moduleDir };
}
const imported = "example.test/lib/v2/pkg";
function fixture(t, { mod = "", version = "v2.1.0", target = {}, source = {} } = {}) {
  const base = mkdtempSync(join(tmpdir(), "infra-lens-go-org-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const consumer = repo(base, "app", {
    "go.mod": `module example.test/app\n\nrequire (\n\texample.test/lib/v2 ${version} // indirect\n)\n${mod}`,
    "cmd/main.go": `package main\n\nimport (\n\tlib "${imported}"\n\t// "example.test/forged"\n)\n\nfunc main() {}\n`,
    "cmd/ignored_test.go": 'package main\nimport "example.test/testonly"\n',
    "sub/go.mod": "module example.test/sub\n",
    "sub/ignored.go": 'package sub\nimport "example.test/nested"\n',
    ...source,
  });
  const lib = repo(base, "fork-with-different-name", {
    "go.mod": "module example.test/lib/v2\n",
    "pkg/lib.go": "package lib\n\nfunc Open() {}\n",
    ...target,
  }, { version: "v2.1.0" });
  return { base, consumer, lib };
}
function run(f, snapshots, ...args) {
  const catalog = join(f.base, "catalog.json");
  writeFileSync(catalog, JSON.stringify({ version: 1, snapshots }));
  return spawnSync(process.execPath, [cli, "go-resolve", "--catalog", catalog, ...args], { encoding: "utf8" });
}
function result(f, snapshots, ...args) {
  const out = run(f, snapshots, ...args);
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}
test("real CLI joins committed imports, module declaration, annotated release and package", t => {
  const f = fixture(t);
  write(join(f.base, "app"), "cmd/main.go", 'package main\nimport "example.test/dirty"\n');
  write(join(f.base, f.lib.id), "pkg/lib.go", "package main\n");
  const r = result(f, [f.consumer, f.lib], "--from", "app");
  assert.equal(r.buildSelectionVerified, false);
  assert.equal(r.query.status, "observed");
  assert.equal(r.edges.length, 1);
  assert.equal(r.unresolved.length, 0);
  const [edge] = r.edges;
  assert.equal(edge.kind, "go-import-at-declared-version");
  assert.equal(edge.requirement.line, 4);
  assert.equal(edge.requirement.version, "v2.1.0");
  assert.equal(edge.requirement.indirect, true);
  assert.deepEqual(edge.imports.map(x => [x.file, x.line]), [["cmd/main.go", 4]]);
  assert.equal(edge.package.revision, f.lib.revision);
  assert.equal(edge.package.file, "pkg/lib.go");
  assert.equal(edge.package.name, "lib");
  assert.equal(edge.crossRepository, true);
});
test("wrong-version and missing catalog never fall back to HEAD", t => {
  const f = fixture(t, { version: "v2.2.0" });
  for (const snapshots of [[f.consumer, f.lib], [f.consumer]]) {
    const r = result(f, snapshots, "--from", "app", "--import", imported);
    assert.deepEqual(r.edges, []);
    assert.equal(r.unresolved[0].reason, "missing-pinned-version");
  }
});
test("duplicate version owners are ambiguous even with matching package names", t => {
  const f = fixture(t);
  const other = repo(f.base, "other", {
    "go.mod": "module example.test/lib/v2\n", "pkg/main.go": "package lib\n",
  }, { version: "v2.1.0" });
  const r = result(f, [f.consumer, f.lib, other], "--from", "app");
  assert.deepEqual(r.edges, []);
  assert.equal(r.unresolved[0].reason, "ambiguous-catalog");
});
test("replace and exclude prevent claiming the declared target", async t => {
  for (const [directive, line] of [
    ["replace example.test/lib/v2 => ../local\n", 6],
    ["exclude example.test/lib/v2 v2.1.0\n", 6],
    ["replace (\nexample.test/lib/v2 v2.1.0 => example.test/fork/v2 v2.2.0\n)\n", 7],
  ]) await t.test(directive.split(" ")[0] + line, child => {
    const f = fixture(child, { mod: directive });
    const r = result(f, [f.consumer, f.lib], "--from", "app");
    assert.equal(r.edges.length, 0);
    assert.equal(r.unresolved[0].reason, "module-override-not-resolved");
    assert.equal(r.unresolved[0].override.line, line);
  });
});
test("module-prefix match does not fabricate a nonexistent or nested package", async t => {
  for (const [name, target] of [["command", { "pkg/lib.go": "package main\n" }],
    ["nested", { "pkg/go.mod": "module example.test/lib/v2/pkg\n" }]]) await t.test(name, child => {
    const f = fixture(child, { target });
    const r = result(f, [f.consumer, f.lib], "--from", "app");
    assert.equal(r.edges.length, 0);
    assert.equal(r.unresolved[0].reason, "package-not-confirmed-at-pin");
  });
});
test("wrong origin, wrong release tag, path traversal and unknown source fail CLI", t => {
  const f = fixture(t);
  for (const entry of [{ ...f.lib, repo: "somewhere/fork-with-different-name" },
    { ...f.lib, version: "v2.9.0" }, { ...f.lib, moduleDir: "../app" }]) {
    assert.notEqual(run(f, [f.consumer, entry], "--from", "app").status, 0);
  }
  assert.notEqual(run(f, [f.consumer], "--from", "absent").status, 0);
});
test("an unobserved requested import is not reported as proven absence", t => {
  const f = fixture(t);
  const r = result(f, [f.consumer, f.lib], "--import", "example.test/no-match");
  assert.deepEqual(r.edges, []);
  assert.deepEqual(r.unresolved, []);
  assert.equal(r.query.status, "no-matching-external-import-observed");
});
test("nested release tag prefixes are checked and pseudo-versions stay unresolved", t => {
  const f = fixture(t);
  const nested = repo(f.base, "nested", { "sdk/go.mod": "module example.test/lib/v2\n",
    "sdk/pkg/lib.go": "package lib\n" }, { moduleDir: "sdk", version: "v2.1.0" });
  const r = result(f, [f.consumer, nested], "--from", "app");
  assert.equal(r.edges[0].package.file, "sdk/pkg/lib.go");
  const g = fixture(t, { version: "v2.0.0-20261217120000-123456789abc" });
  assert.equal(result(g, [g.consumer, g.lib], "--from", "app").unresolved[0].reason, "unsupported-declared-version");
});
test("stable pins with the wrong module major do not become edges", t => {
  const f = fixture(t, { version: "v1.2.0" });
  const r = result(f, [f.consumer, f.lib], "--from", "app");
  assert.equal(r.unresolved[0].reason, "module-major-mismatch");
  assert.deepEqual(r.edges, []);
});

function orgRun(f, repositories, ...args) {
  const inventory = join(f.base, "inventory.json");
  writeFileSync(inventory, JSON.stringify({ version: 1, organization: "org", repositories }));
  return spawnSync(process.execPath, [cli, "go-resolve", "--inventory", inventory, ...args], { encoding: "utf8" });
}
const repoPin = ({ repo, checkout, revision }) => ({ repo, checkout, revision });

test("org inventory discovers pinned nested modules and reports inaccessible and non-Go repositories", t => {
  const f = fixture(t, { source: {
    "sub/ignored.go": `package sub\nimport "${imported}"\n`,
    "sub/go.mod": "module example.test/sub\nrequire example.test/lib/v2 v2.1.0\n",
    "vendor/stuff/go.mod": "module example.test/vendored\n",
  } });
  const noGo = repo(f.base, "no-go", { "README.md": "Example\n" });
  write(join(f.base, "app"), "untracked/go.mod", "module example.test/untracked\n");
  const pins = [f.consumer, f.lib, noGo].map(repoPin).concat({ repo: "org/inaccessible", availability: "unavailable" });
  const run = orgRun(f, pins, "--to", "org-2.1", "--import", imported);
  assert.equal(run.status, 0, run.stderr);
  const r = JSON.parse(run.stdout);
  assert.deepEqual(r.inventory.repositories.map(x => [x.status, x.modules.length]), [
    ["go-modules-observed", 2], ["go-modules-observed", 1], ["no-eligible-go-module-observed", 0], ["unavailable", 0],
  ]);
  assert.equal(r.inventory.completeness, "authorized-input-only");
  assert.equal(r.query.direction, "incoming");
  assert.deepEqual(r.edges.map(e => [e.imports[0].file, e.package.revision, e.to, e.crossRepository]), [
    ["cmd/main.go", f.lib.revision, "org-2.1", true], ["sub/ignored.go", f.lib.revision, "org-2.1", true],
  ]);
  assert.equal(r.unresolved.length, 0);
  assert.equal(r.buildSelectionVerified, false);
  assert.ok(!run.stdout.includes("checkout"));
});

test("incoming queries do not claim references to a different declared pin", t => {
  const f = fixture(t, { version: "v2.2.0" });
  const old = f.lib.revision;
  write(join(f.base, f.lib.id), "pkg/lib.go", "package lib\n\nfunc Open2() {}\n");
  const root = join(f.base, f.lib.id);
  git(root, "add", ".");
  git(root, "commit", "-qm", "new release");
  git(root, "tag", "v2.2.0");
  const pin = { ...repoPin(f.lib), revision: git(root, "rev-parse", "HEAD") };
  const run = orgRun(f, [repoPin(f.consumer), repoPin(f.lib), pin], "--to", "org-2.1", "--import", imported);
  assert.equal(run.status, 0, run.stderr);
  const r = JSON.parse(run.stdout);
  assert.equal(r.snapshots.find(s => s.id === "org-2.1").revision, old);
  assert.deepEqual(r.edges, []);
  assert.equal(r.unresolved[0].reason, "different-declared-pin");
  assert.equal(r.unresolved[0].to, "org-3.1");
});

test("inventory fails closed on foreign owner, duplicate revision, conflicting options or unknown pin", t => {
  const f = fixture(t);
  for (const pins of [[{ ...repoPin(f.consumer), repo: "other/app" }],
    [repoPin(f.lib), { ...repoPin(f.lib), repo: f.lib.repo.toUpperCase() }],
    [{ ...repoPin(f.lib), revision: "0".repeat(40) }]]) {
    assert.notEqual(orgRun(f, pins).status, 0);
  }
  assert.notEqual(orgRun(f, [repoPin(f.lib)], "--catalog", "x.json").status, 0);
  assert.notEqual(orgRun(f, [repoPin(f.lib)], "--to", "absent").status, 0);
});
test("unavailable-only scope and ambiguous release tags make no claims of absence or pinning", t => {
  const f = fixture(t);
  const unavailable = orgRun(f, [{ repo: "org/unknown", availability: "unavailable" }], "--import", imported);
  assert.equal(unavailable.status, 0, unavailable.stderr);
  assert.equal(JSON.parse(unavailable.stdout).query.status, "no-matching-external-import-observed");
  git(join(f.base, f.lib.id), "tag", "v2.2.0");
  const r = JSON.parse(orgRun(f, [f.consumer, f.lib].map(repoPin), "--import", imported).stdout);
  assert.equal(r.inventory.repositories[1].modules[0].release, "ambiguous-local-release");
  assert.deepEqual(r.edges, []);
  assert.equal(r.unresolved[0].reason, "missing-pinned-version");
});

const optionalGo = /^go version go/.test(spawnSync("go", ["version"], { encoding: "utf8", timeout: 1000 }).stdout ?? "");
test("symbol lookup requires exact import and destination and does not infer a wrong-pin call", t => {
  const f = fixture(t, { version: "v2.2.0" });
  const pins = [f.consumer, f.lib].map(repoPin);
  assert.notEqual(orgRun(f, pins, "--symbol", "Open", "--to", "org-2.1").status, 0);
  const run = orgRun(f, pins, "--symbol", "Open", "--import", imported, "--to", "org-2.1");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).symbolEvidence.status, "no-eligible-cross-repository-edges");
});
test("symbol evidence confirms the pinned function and rejects local shadowing, members and quoted examples", { skip: !optionalGo }, t => {
  const f = fixture(t, { source: {
    "cmd/main.go": `package main
import named "${imported}"
func main() {
  named.Open(1)
  _ = named.Open
  _ = "named.Open()"
  // named.Open()
  local := struct { Open func() }{}
  local.Open()
  named := local
  named.Open()
}`,
    "cmd/example.go": `package main
import "${imported}"
func another() {
  //line arbitrary.go:900
  lib.Open()
}`,
  } });
  write(join(f.base, "app"), "cmd/main.go", "package main\n");
  const run = orgRun(f, [f.consumer, f.lib].map(repoPin), "--to", "org-2.1", "--import", imported, "--symbol", "Open");
  assert.equal(run.status, 0, run.stderr);
  const { rows } = JSON.parse(run.stdout).symbolEvidence;
  assert.equal(rows[0].status, "observed");
  assert.deepEqual(rows[0].calls.map(x => [x.file, x.line]), [["cmd/example.go", 5], ["cmd/main.go", 4]]);
  assert.deepEqual(rows[0].definitions, [{ repo: f.lib.repo, revision: f.lib.revision, file: "pkg/lib.go", line: 3 }]);
});
test("symbol lookup cannot turn package types into callable definitions", { skip: !optionalGo }, t => {
  const f = fixture(t, { target: { "pkg/lib.go": "package lib\ntype Open int\n" } });
  const run = orgRun(f, [f.consumer, f.lib].map(repoPin), "--to", "org-2.1", "--import", imported, "--symbol", "Open");
  assert.equal(run.status, 0, run.stderr);
  const { rows } = JSON.parse(run.stdout).symbolEvidence;
  assert.equal(rows[0].status, "missing-or-ambiguous-function");
  assert.deepEqual(rows[0].calls, []);
});

test("saved Go call snapshot preserves source scope, offline MCP direction and Studio citations", { skip: !optionalGo }, t => {
  const f = fixture(t, { source: {
    "cmd/main.go": `package main\nimport lib "${imported}"\nfunc main() { lib.Open() }\n`,
    "sub/go.mod": "module example.test/sub\nrequire example.test/lib/v2 v2.1.0\n",
    "sub/ignored.go": `package sub\nimport lib "${imported}"\nvar held = lib.Open\n`,
    "unknown/go.mod": "module example.test/unknown\n",
    "unknown/main.go": "package unknown\n",
  } });
  const pins = [f.consumer, f.lib].map(repoPin).concat({ repo: "org/missing", availability: "unavailable" });
  const args = ["--to", "org-2.1", "--import", imported, "--symbol", "Open"];
  const defaults = orgRun(f, pins, ...args);
  assert.equal(defaults.status, 0, defaults.stderr);
  assert.equal(JSON.parse(defaults.stdout).sourceQuery, undefined);
  const run = orgRun(f, pins, ...args, "--snapshot");
  assert.equal(run.status, 0, run.stderr);
  const snapshot = JSON.parse(run.stdout);
  assert.equal(snapshot.readOnly, true);
  const graph = snapshot.environments.source;
  assert.deepEqual(graph.edges.map(e => [e.from, e.to]), [["org-1.1", "org-2.1"]]);
  assert.equal(graph.edges[0].sourceCall.definition.revision, f.lib.revision);
  assert.ok(!run.stdout.includes(f.base));
  const file = join(f.base, "go-call.json");
  writeFileSync(file, run.stdout);
  const cliRun = (...params) => execFileSync(process.execPath, [cli, ...params], { encoding: "utf8", cwd: f.base });
  const ask = (from, to) => JSON.parse(cliRun("path", "--spec", file, "--from", from, "--to", to));
  const found = ask("org-1.1", "org-2.1");
  assert.equal(found.found, true);
  assert.equal(found.sourceScope.direction, "caller-to-target");
  assert.equal(found.edges[0].sourceCall.definition.line, 3);
  assert.equal(found.edges[0].reference.file, "cmd/main.go");
  assert.equal(found.sourceScope.runtimeVerified, false);
  assert.equal(ask("org-2.1", "org-1.1").sourceScope.status, "outside-queried-direction");
  assert.equal(ask("org-1.2", "org-2.1").sourceScope.status, "bounded-no-direct-call");
  assert.equal(ask("org-1.3", "org-2.1").sourceScope.status, "unknown-no-evaluated-edge");
  assert.ok(ask("org-1.3", "org-2.1").sourceScope.unavailable.some(x => x.repo === "org/missing"));
  const requests = [
    { method: "tools/list", params: {} },
    { method: "tools/call", params: { name: "infra_path", arguments: { from: "org-1.1", to: "org-2.1" } } },
  ].map((r, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, ...r })).join("\n") + "\n";
  const mcp = execFileSync(process.execPath, [cli, "mcp", "--spec", file], { encoding: "utf8", input: requests });
  const [tools, result] = mcp.trim().split("\n").map(line => JSON.parse(line));
  assert.ok(!tools.result.tools.some(tool => tool.name === "infra_scan_repo"));
  assert.deepEqual(JSON.parse(result.result.content[0].text), found);
  const html = join(f.base, "index.html");
  cliRun("build-ui", "--spec", file, "--out", html);
  const page = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(page.sourceQuery.symbol, "Open");
  const markup = readFileSync(html, "utf8");
  assert.match(markup, /Pinned Go source calls/);
  assert.match(markup, /caller-to-target/);
  assert.match(markup, /pkg\/lib\.go:3/);
  assert.doesNotMatch(markup, /<script[^>]+src=["']https?:\/\//);
});
