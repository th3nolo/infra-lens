import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
