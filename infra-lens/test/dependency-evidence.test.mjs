import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { scanRepository } from "../src/scanner.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const full = "0123456789abcdef0123456789abcdef01234567";
function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "infra-dependency-test-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), {recursive: true});
    writeFileSync(join(root, path), text);
  }
  return root;
}
function git(root, ...args) {
  return execFileSync("git", ["-c", "user.name=CI", "-c", "user.email=ci@example.invalid", "-C", root, ...args],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}).trim();
}
function cites(root, edges) {
  for (const {sites} of edges) for (const {file, line, text} of sites) {
    if (line !== null) assert.equal(readFileSync(join(root, file), "utf8").split(/\r?\n/u)[line - 1], text);
  }
}
function dest(spec, edge) { return spec.nodes.find(node => node.id === edge.to); }

test("CLI opt-in retains verbatim manifest and pin evidence without changing default architecture", t => {
  const root = fixture(t, {
    "go.mod": "module example.invalid/service\nrequire (\n github.com/cockroachdb/pebble v1.2.3 // indirect\n go.etcd.io/etcd/client/v3 v3.6.0\n)\nreplace github.com/cockroachdb/pebble => ../fork\n",
    "package.json": '{ "dependencies": {"typescript":"~6.0.1","unmapped":"workspace:*"}, "engines": {"node":">=20.9.0"}, "custom":{"dependencies":{"phantom":"1"}}}\n',
    ".nvmrc": "24.23.0\r\n",
    "LLAMA_CPP_VERSION": "b13448\n",
    "composer.json": '{"require":{"php":"^8.3","example/vendor":"1.*"}}',
    "pyproject.toml": '[build-system]\nrequires = [\n "torch == 2.14.0",\n]\n[project]\ndependencies = [\n "package[extra] >= 1",\n]\n[tool.other]\ndependencies = ["phantom==1"]\n',
    "requirements/common.txt": "transformers >= 5.18.0, < 5.28.0\n-r dev.txt\n# phantom==1\n",
    "Cargo.toml": '[package]\nname = "local"\n[dependencies]\nserde = { version = "1", features = ["derive"] }\n',
    "Pipfile": '[packages]\nrequests = "*"\n',
    "apps/empty/package.json": '{"name":"empty"}\n',
  });
  const defaultSpec = scanRepository(root);
  assert.equal(defaultSpec.dependencies, undefined);
  const spec = JSON.parse(execFileSync(process.execPath, [cli, "scan", "--include-dependencies", root],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  const deps = spec.dependencies;
  assert.ok(deps);
  assert.equal(spec.project.kind, defaultSpec.project.kind);
  const find = (name, scope) => deps.edges.find(x => x.declared === name && (!scope || x.scope === scope));
  assert.equal(find("github.com/cockroachdb/pebble").version, "v1.2.3");
  assert.equal(dest(deps, find("go.etcd.io/etcd/client/v3")).repo, "etcd-io/etcd");
  assert.equal(find("go.etcd.io/etcd/client/v3").identity.mapKey, "go.etcd.io/etcd/client/v3");
  assert.equal(find("torch").version, "== 2.14.0");
  assert.equal(find("torch").scope, "build-system.requires");
  assert.equal(find("transformers").version, ">= 5.18.0, < 5.28.0");
  assert.equal(find("package").version, ">= 1");
  assert.equal(find("serde").version, "1");
  assert.equal(find("requests").version, "*");
  assert.equal(find("example/vendor").version, "1.*");
  assert.equal(find("node", "engines").version, ">=20.9.0");
  assert.equal(find("LLAMA_CPP_VERSION").version, "b13448");
  assert.equal(find("LLAMA_CPP_VERSION").versionScheme, "upstream-revision");
  assert.equal(deps.edges.find(x => x.sites[0].file === ".nvmrc").version, "24.23.0");
  for (const path of [".nvmrc", "LLAMA_CPP_VERSION", "requirements/common.txt", "composer.json"]) {
    assert.ok(spec.project.coverage.analyzed.includes(path));
    assert.ok(!spec.project.coverage.skipped.some(x => x.path === path));
  }
  assert.equal(dest(deps, find("unmapped")).repo, null);
  assert.equal(find("unmapped").version, "workspace:*");
  assert.ok(!find("phantom") && !deps.edges.some(x => x.sites[0].file === "apps/empty/package.json"));
  cites(root, deps.edges);
});

test("committed gitlinks recognize empty checkouts and keep unpaired declarations unresolved", t => {
  const root = fixture(t, {
    ".gitmodules": '[submodule "llvm"]\n path = src/llvm-project\n url = https://github.com/rust-lang/llvm-project.git\n branch = stable\n[submodule "cargo"]\n path = src/tools/cargo\n url = ssh://git@github.com/rust-lang/cargo.git\n[submodule "old-cargo"]\n path = src/old-cargo\n url = ssh://git@github.com/rust-lang/cargo.git\n[submodule "other"]\n path = src/relative\n url = ../sibling\n',
  });
  git(root, "init", "--quiet");
  git(root, "add", ".gitmodules");
  for (const p of ["src/llvm-project", "src/tools/cargo", "src/unpaired"]) git(root, "update-index", "--add", "--cacheinfo", "160000," + full + "," + p);
  git(root, "commit", "--quiet", "-m", "Add declared and unpaired gitlinks");
  mkdirSync(join(root, "src/llvm-project"), {recursive: true});
  const {dependencies: deps, scanMeta} = scanRepository(root, "rust", "rust-lang", {includeDependencies: true});
  assert.equal(scanMeta.commitSha, git(root, "rev-parse", "HEAD"));
  assert.equal(deps.gitlinks, "read");
  const byPath = path => deps.edges.find(x => x.path === "src/" + path);
  const llvm = byPath("llvm-project");
  assert.equal(llvm.kind, "submodule");
  assert.equal(llvm.branch, "stable");
  assert.equal(llvm.revision, full);
  assert.equal(llvm.hasWorkingTree, false);
  assert.equal(llvm.url, "https://github.com/rust-lang/llvm-project");
  assert.equal(llvm.identity.mapKey, "rust-lang/llvm-project");
  assert.equal(dest(deps, llvm).repo, "rust-lang/llvm-project");
  assert.equal(dest(deps, llvm).upstream, "llvm/llvm-project");
  assert.equal(dest(deps, byPath("tools/cargo")).repo, "rust-lang/cargo");
  assert.equal(byPath("tools/cargo").url, "https://github.com/rust-lang/cargo");
  assert.equal(byPath("tools/cargo").revision, full);
  assert.equal(dest(deps, byPath("old-cargo")).repo, null);
  assert.equal(byPath("old-cargo").url, "ssh://git@github.com/rust-lang/cargo.git");
  assert.equal(byPath("old-cargo").revision, null);
  assert.equal(byPath("old-cargo").identity.reason, "gitmodules-entry-without-gitlink");
  assert.equal(dest(deps, byPath("relative")).repo, null);
  assert.equal(byPath("relative").identity.reason, "gitmodules-entry-without-gitlink");
  assert.equal(byPath("unpaired").identity.reason, "gitlink-without-gitmodules-entry");
  assert.equal(byPath("unpaired").revision, full);
  assert.deepEqual(byPath("unpaired").sites, []);
  cites(root, deps.edges);
  const declarations = readFileSync(join(root, ".gitmodules"), "utf8");
  writeFileSync(join(root, ".gitmodules"), declarations + "# dirty\n");
  const dirty = scanRepository(root, "rust", "rust-lang", {includeDependencies: true});
  assert.equal(dirty.scanMeta.commitSha, null);
  assert.equal(dirty.dependencies.gitlinks, "unavailable");
  const unverified = dirty.dependencies.edges.find(x => x.path === "src/llvm-project");
  assert.equal(unverified.identity.reason, "gitlinks-unavailable");
  assert.equal(dest(dirty.dependencies, unverified).repo, null);
});

test("vendor provenance keeps distinct map, explicit documentation and name-only review", t => {
  const root = fixture(t, {
    "contrib/llvm-project/llvm/LICENSE.TXT": "Copyright Authors\n",
    "contrib/example/CMakeLists.txt": "project(example)\n",
    "contrib/example/LICENSE": "Upstream: https://github.com/real/example\n",
    "contrib/generic/CMakeLists.txt": "project(generic)\n",
    "contrib/generic/LICENSE": "Upstream: https://github.com/unrelated/license/blob/main/LICENSE\n",
    "go.mod": "module local\nrequire go.etcd.io/etcd/client/v3 v3.0.0\n",
  });
  const spec = scanRepository(root, "project", "org", {includeDependencies: true});
  const {dependencies: deps} = spec;
  const find = path => deps.edges.find(x => x.path === path);
  assert.equal(dest(deps, find("contrib/llvm-project")).repo, "llvm/llvm-project");
  assert.equal(find("contrib/llvm-project").identity.mapKey, "contrib/llvm-project");
  assert.equal(find("contrib/llvm-project").sites[0].kind, "directory");
  assert.equal(find("contrib/llvm-project").sites[0].origin, "working-tree");
  assert.equal(find("contrib/example").identity.source, "upstream-documentation");
  assert.equal(dest(deps, find("contrib/example")).repo, "real/example");
  assert.deepEqual(deps.nameMatches, [{path: "contrib/generic", name: "generic", confidence: "medium"}]);
  assert.equal(dest(deps, find("contrib/generic")).repo, null);
  assert.ok(find("contrib/llvm-project").hasWorkingTree);
  cites(root, deps.edges);
  const noMap = scanRepository(root, "project", "org",
    {includeDependencies: true, dependencyMap: {schemaVersion: 1, entries: {}}}).dependencies;
  const vanity = noMap.edges.find(x => x.declared === "go.etcd.io/etcd/client/v3");
  assert.equal(dest(noMap, vanity).repo, null);
  assert.equal(vanity.identity.source, "unresolved");
  assert.equal(vanity.declared, "go.etcd.io/etcd/client/v3");
});

test("malformed input and misleading lookalikes do not mint dependency identities", t => {
  const root = fixture(t, {
    "package.json": '{"dependencies":{"real":"1"},"dependencies":{"bogus":"1"}}',
    "requirements.txt": "bad @ https://user:secret@example.invalid/download\n",
    ".gitmodules": '[submodule "unsafe"]\npath = ../not-allowed\nurl = https://github.com/fake/target\n[submodule "fake"]\npath = safe\nurl = https://github.com/looks/legitimate\nurl = https://github.com/fake/target\n[submodule "credential"]\npath = private\nurl = https://user:secret@example.invalid/private\n',
    "go.mod": "module local\nreplace github.com/fake/target => /local\n",
    "pyproject.toml": '[tool.x]\ndescription = """\n[project]\ndependencies = ["bogus"]\n"""\n',
  });
  writeFileSync(join(root, "requirements-invalid.txt"), Buffer.concat([
    Buffer.from("fake==1 # invalid byte: "), Buffer.from([255]), Buffer.from("\n"),
  ]));
  if (process.platform !== "win32") symlinkSync("../outside", join(root, "safe"));
  const {dependencies: deps} = scanRepository(root, "project", "org", {includeDependencies: true});
  assert.equal(deps.edges.length, 2);
  assert.ok(deps.nodes.every(x => x.repo === null));
  assert.ok(deps.edges.every(x => !x.revision && !x.hasWorkingTree));
  assert.doesNotMatch(JSON.stringify(deps), /secret|bogus|fake\/target/u);
});

test("long dependency lines report omitted declarations without losing short-line evidence", t => {
  const entries = Object.fromEntries(Array.from({length: 375}, (_, i) => ["fixture-component-" + i, "1.0.0"]));
  const row = ' "dependencies": ' + JSON.stringify(entries) + ',';
  assert.ok(row.length > 8192);
  const root = fixture(t, {"package.json": [
    '{"name":"fixture",', row, ' "devDependencies":{"visible":"2.0.0"}', '}',
  ].join("\r\n")});
  const plain = scanRepository(root);
  assert.deepEqual(plain.project.coverage.capsApplied, []);
  const spec = JSON.parse(execFileSync(process.execPath, [cli, "scan", root, "--include-dependencies", "--json"],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  const {coverage} = spec.project;
  assert.deepEqual(coverage.capsApplied, [{path: "package.json", reason: "dependency-line-too-long",
    lines: [2], maxLength: 8192, omittedDeclarations: Object.keys(entries).length}]);
  assert.deepEqual(spec.scanMeta.config.limits.capsApplied, coverage.capsApplied);
  assert.deepEqual(coverage.analyzed, ["package.json"]);
  assert.deepEqual(coverage.skipped, []);
  assert.deepEqual(spec.dependencies.observedManifests, []);
  assert.deepEqual(spec.dependencies.edges.map(edge => [edge.declared, edge.sites[0].line]), [["visible", 3]]);
  assert.doesNotMatch(JSON.stringify(spec.dependencies), /fixture-component-/);
  cites(root, spec.dependencies.edges);
});

test("the quote limit is inclusive and a multi-line declaration is omitted only once", t => {
  const exact = '{"dependencies":{"bounded":"1"}}'.padEnd(8192);
  const root = fixture(t, {
    "package.json": exact,
    "sub/package.json": ['{"dependencies":{', ' "omitted":'.padEnd(8193), ' "1"'.padEnd(8194), '}}'].join("\n"),
    "requirements.txt": "visible==1\n",
  });
  const spec = scanRepository(root, "fixture", "example", {includeDependencies:true});
  assert.deepEqual(spec.project.coverage.capsApplied, [{path: "sub/package.json", reason: "dependency-line-too-long",
    lines: [2, 3], maxLength: 8192, omittedDeclarations: 1}]);
  assert.deepEqual(spec.dependencies.observedManifests, ["package.json", "requirements.txt"]);
  assert.deepEqual(spec.dependencies.edges.map(edge => edge.declared), ["bounded", "visible"]);
  assert.equal(spec.dependencies.edges[0].sites[0].text, exact);
});

test("the dependency input limit reports the path without estimating an unread declaration count", t => {
  const maxLength = 2 * 1024 * 1024;
  const root = fixture(t, {"package.json": '{"name":"large"}'.padEnd(maxLength + 1)});
  const spec = scanRepository(root, "fixture", "example", {includeDependencies: true});
  assert.deepEqual(spec.project.coverage.capsApplied,
    [{path: "package.json", reason: "dependency-input-too-long", maxLength}]);
  assert.deepEqual(spec.dependencies.observedManifests, []);
  assert.deepEqual(spec.dependencies.edges, []);
});

test("a capped replacement stays out of organization joins and is visible in offline coverage", t => {
  const root = fixture(t, {
    "app/go.mod": ["module github.com/team/app", "require github.com/team/lib v1.0.0",
      "replace github.com/team/lib => github.com/team/fork v1.0.1 // " + "x".repeat(8200)].join("\n"),
    "lib/go.mod": "module github.com/team/lib\n",
  });
  const repositories = ["app", "lib"].map(checkout => {
    const path = join(root, checkout);
    git(path, "init", "--quiet", "--template=");
    git(path, "add", "go.mod");
    git(path, "-c", "commit.gpgsign=false", "commit", "-qm", "local module");
    return {repo: "team/" + checkout, checkout, revision: git(path, "rev-parse", "HEAD")};
  });
  const inventory = join(root, "inventory.json"), snapshot = join(root, "app.json");
  writeFileSync(inventory, JSON.stringify({version: 1, repositories}));
  const run = (args, input) => JSON.parse(execFileSync(process.execPath, [cli, ...args],
    {input, encoding: "utf8", stdio: [input ? "pipe" : "ignore", "pipe", "pipe"]}));
  const {org} = run(["scan-org", "--inventory", inventory, "--json"]);
  assert.deepEqual(org.edges, []);
  assert.deepEqual(org.unmatched, []);
  const [app, lib] = org.repos;
  assert.deepEqual(app.observedManifests, []);
  assert.deepEqual(app.capsApplied, [{path: "go.mod", reason: "dependency-line-too-long",
    lines: [3], maxLength: 8192, omittedDeclarations: 1}]);
  assert.deepEqual(lib.observedManifests, ["go.mod"]);
  assert.equal(lib.capsApplied, undefined);

  const spec = run(["scan", join(root, "app"), "--include-dependencies", "--json"]);
  writeFileSync(snapshot, JSON.stringify(spec));
  const request = JSON.stringify({jsonrpc: "2.0", id: 1, method: "resources/read",
    params: {uri: "infra://" + spec.project.id + "/coverage.json"}}) + "\n";
  const response = run(["mcp", "--read-only", "--spec", snapshot], request);
  assert.deepEqual(JSON.parse(response.result.contents[0].text), spec.project.coverage);
  assert.deepEqual(spec.project.coverage.capsApplied, app.capsApplied);
});

test("setup.py contributes only static requirements wired to setuptools", t => {
  const root = fixture(t, {"setup.py": [
    "from setuptools import setup",
    "import re",
    'open("not-executed", "w").write("unexpected")',
    '_deps = ["torch>=2.6", "not-used>=1"]',
    'deps = {b: a for a, b in (re.findall(r"^(([^!=<>~ ]+)(?:[!=<>~ ].*)?$)", x)[0] for x in _deps)}',
    "def deps_list(*pkgs):",
    "    return [deps[pkg] for pkg in pkgs]",
    "extras = {}",
    'extras["torch"] = deps_list("torch")',
    'extras["dynamic"] = deps_list("not-used") if flag else []',
    'if __name__ == "__main__":',
    '    setup(install_requires=["literal==1"], extras_require=extras)',
    "",
  ].join("\n")});
  const scan = () => JSON.parse(execFileSync(process.execPath, [cli, "scan", "--include-dependencies", root],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]})).dependencies;
  const deps = scan();
  const torch = deps.edges.find(edge => edge.declared === "torch");
  assert.equal(torch?.version, ">=2.6");
  assert.equal(dest(deps, torch)?.repo, "pytorch/pytorch");
  assert.equal(torch.sites[0].line, 4);
  assert.ok(deps.edges.some(edge => edge.declared === "literal"));
  assert.ok(!deps.edges.some(edge => edge.declared === "not-used"));
  assert.throws(() => readFileSync(join(root, "not-executed")), {code: "ENOENT"});
  cites(root, deps.edges);
  const original = readFileSync(join(root, "setup.py"), "utf8");
  writeFileSync(join(root, "setup.py"), original.replace('    setup(', '    another_setup('));
  assert.equal(scan().edges.length, 0);
  writeFileSync(join(root, "setup.py"), original.replace('extras["dynamic"]', 'extras["torch"]'));
  assert.ok(!scan().edges.some(edge => edge.declared === "torch"));
  writeFileSync(join(root, "setup.py"), original.replace("extras = {}", '_deps.append("mutated==1")\nextras = {}'));
  assert.ok(!scan().edges.some(edge => edge.declared === "torch"));
});

test("Go replacement precedence and excludes retain source evidence and fail closed", t => {
  const root = fixture(t, {"go.mod": [
    "module example.invalid/main", "require (", " github.com/acme/lib v1.0.0", " github.com/acme/local v1.0.0",
    " github.com/acme/bad v1.0.0", " github.com/acme/duplicate v1.0.0", " github.com/acme/still v1.0.0",
    " github.com/other/dep v0.3.0", ")", "replace (",
    " github.com/acme/lib => github.com/acme/wildcard v1.3.0",
    " github.com/acme/lib v1.0.0 => github.com/acme/lib-fork v1.2.0",
    " github.com/acme/local => ../local", " github.com/acme/bad => vanity.example/bad v1.1.0",
    " github.com/acme/duplicate => github.com/acme/first v1.2.0",
    " github.com/acme/duplicate => github.com/acme/second v1.2.0",
    " github.com/acme/still v1.0.1 => github.com/acme/first v1.2.0", ")",
    "exclude (", " github.com/other/dep v0.2.0", " github.com/other/dep v0.3.0", ")", "",
  ].join("\n")});
  const {dependencies: deps} = JSON.parse(execFileSync(process.execPath, [cli, "scan", root, "--include-dependencies"],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  const edge = suffix => deps.edges.find(x => x.declared.endsWith("/" + suffix));
  assert.equal(dest(deps, edge("lib")).repo, "acme/lib-fork");
  assert.equal(edge("lib").identity.source, "go-mod-replace");
  assert.equal(edge("lib").version, "v1.0.0");
  assert.equal(edge("lib").override.version, "v1.2.0");
  assert.deepEqual(edge("lib").sites.map(s => s.line), [3, 12]);
  for (const [name, reason] of [["local","local-override"],["bad","unsupported-replacement"],["duplicate","ambiguous-replacement"]]) {
    assert.equal(dest(deps, edge(name)).repo, null);
    assert.equal(edge(name).identity.reason, "go-mod-" + reason);
  }
  assert.equal(edge("local").override.target, "../local");
  assert.equal(dest(deps, edge("still")).repo, "acme/still");
  assert.equal(edge("still").override, undefined);
  assert.equal(dest(deps, edge("dep")).repo, "other/dep");
  assert.deepEqual(edge("dep").exclusions, [{version:"v0.2.0",line:20},{version:"v0.3.0",line:21}]);
  git(root, "init", "-q");
  git(root, "add", "go.mod");
  git(root, "-c", "commit.gpgsign=false", "commit", "-qm", "pinned Go fixture");
  const inventory = join(root, "..", "inventory" + root.split(/[\\/]/).pop() + ".json");
  t.after(() => rmSync(inventory, { force: true }));
  writeFileSync(inventory, JSON.stringify({ version: 1, repositories: [
    { repo: "acme/main", checkout: root, revision: git(root, "rev-parse", "HEAD") },
  ] }));
  const {org} = JSON.parse(execFileSync(process.execPath, [cli, "scan-org", "--inventory", inventory], {encoding: "utf8"}));
  const redirected = org.edges.find(item => item.to === "acme/lib-fork");
  assert.equal(redirected.sites[0].override.version, "v1.2.0");
  const constrained = org.edges.find(item => item.to === "other/dep");
  assert.deepEqual(constrained.sites[0].exclusions, edge("dep").exclusions);
  assert.equal(org.unmatched.find(item => item.declared.endsWith("/local")).override.target, "../local");
  cites(root, deps.edges);
});

test("GitHub-only sibling resolution and nested gitmodules attribution", t => {
  const module = (path, url) => '[submodule "' + path + '"]\n path = ' + path + '\n url = ' + url + '\n';
  const root = fixture(t, {
    ".gitmodules": module("backend", "../backend.git") + module("frontend", "../frontend") + module("old", "../old") +
      module("too-far", "../../outside.git") + module("below", "./child") +
      module("absolute", "https://github.com/other-owner/absolute.git"),
    "aaa/.gitmodules": module("invented", "https://github.com/malicious/invented"),
    "zzz/.gitmodules": module("invented", "https://github.com/malicious/invented"),
  });
  git(root, "init", "--quiet");
  git(root, "add", ".gitmodules", "aaa/.gitmodules", "zzz/.gitmodules");
  for (const path of ["backend", "frontend", "too-far", "below", "absolute"]) {
    git(root, "update-index", "--add", "--cacheinfo", "160000," + full + "," + path);
  }
  git(root, "commit", "--quiet", "-m", "Record submodule declarations");
  mkdirSync(join(root, "backend"));
  writeFileSync(join(root, "backend/.gitmodules"), module("inner", "../inner.git"));
  const scan = () => JSON.parse(execFileSync(process.execPath, [cli, "scan", root, "--include-dependencies"],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  for (const origin of [null, "https://other.invalid/owner/super.git", "https://token@github.com/owner/super.git",
    "github.com/owner/super/extra", "https://github.com/owner/super.git", "git@github.com:owner/super.git"]) {
    if (origin) git(root, "config", "remote.origin.url", origin);
    const spec = scan();
    const {dependencies: deps} = spec;
    const byPath = path => deps.edges.find(x => x.path === path);
    const known = origin?.startsWith("https://github.com/") || origin?.startsWith("git@github.com:");
    for (const path of ["backend", "frontend"]) {
      assert.equal(dest(deps, byPath(path)).repo, known ? "owner/" + path : null);
      assert.equal(byPath(path).identity.source, known ? "gitmodules-relative" : "unresolved");
      assert.equal(byPath(path).declared, "../" + path + (path === "backend" ? ".git" : ""));
    }
    assert.equal(dest(deps, byPath("old")).repo, null);
    assert.equal(byPath("old").identity.reason, "gitmodules-entry-without-gitlink");
    assert.equal(byPath("old").originRepo, undefined);
    assert.equal(byPath("backend").revision, full);
    assert.equal(byPath("backend").originRepo, known ? "owner/super" : undefined);
    assert.equal(byPath("too-far").identity.reason, "unsupported-submodule-url");
    assert.equal(byPath("below").identity.reason, "unsupported-submodule-url");
    assert.equal(dest(deps, byPath("absolute")).repo, "other-owner/absolute");
    assert.equal(byPath("absolute").identity.source, "gitmodules");
    assert.equal(byPath("invented"), undefined);
    assert.equal(byPath("inner"), undefined);
    assert.deepEqual(deps.nestedGitmodules, [
      {path:"aaa/.gitmodules",reason:"nested-gitmodules-not-owner"},
      {path:"backend/.gitmodules",reason:"nested-gitmodules-not-owner",ownerPath:"backend",
        ownerRepo:known ? "owner/backend" : null,ownerRevision:full},
      {path:"zzz/.gitmodules",reason:"nested-gitmodules-not-owner"},
    ]);
  }
});

test("root vendor/modules.txt proves declared vendoring without guessing replacement destinations", t => {
  const file = "vendor/modules.txt";
  const root = fixture(t, {
    "go.mod": "module example.invalid/main\n",
    "vendor/github.com/acme/vendored/README.md": "Plain vendored files.\n",
    "fake/vendor/modules.txt": "# github.com/acme/phantom v1.0.0\n",
  });
  const scan = () => JSON.parse(execFileSync(process.execPath, [cli, "scan", root, "--include-dependencies"],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  assert.deepEqual(scan().dependencies.edges, []);
  writeFileSync(join(root,file), [
    "# github.com/acme/vendored v1.0.0", "## explicit; go 1.24", "github.com/acme/vendored/pkg",
    "# vanity.example/mod v2.1.0", "# github.com/acme/local v1.0.0 => ../fork",
    "## explicit", "# github.com/acme/local => ../fork", "# github.com/acme/replaced => github.com/fork/target v1.2.0", "",
  ].join("\n"));
  const {dependencies: deps, project} = scan();
  assert.equal(deps.edges.length, 4);
  assert.ok(project.coverage.analyzed.includes(file));
  const find = suffix => deps.edges.find(edge => edge.declared.endsWith("/" + suffix));
  const published = find("vendored");
  assert.equal(dest(deps, published).repo, "acme/vendored");
  assert.equal(published.identity.source, "vendor-modules-txt");
  assert.equal(published.kind, "vendored");
  assert.equal(published.version, "v1.0.0");
  assert.equal(published.explicit, true);
  assert.deepEqual(published.sites.map(site => [site.file,site.line]), [[file,1],[file,2]]);
  assert.equal(dest(deps, find("mod")).repo, null);
  for (const suffix of ["local", "replaced"]) {
    assert.equal(dest(deps, find(suffix)).repo, null);
    assert.equal(find(suffix).identity.reason, "vendor-module-replacement-unresolved");
    assert.ok(find(suffix).vendorReplacements.length);
  }
  cites(root, deps.edges);
});

test("CLI preserves direct Git declarations without inferring package or registry identities", t => {
  const root = fixture(t, {
    "crates/a/Cargo.toml": '[package]\nname = "a"\n\n[dependencies]\n\nfoo = { git = "https://github.com/acme/foo", branch = "main", rev = "abcd", tag = "v1" }\nbar = { git = "https://gitlab.com/acme/bar" }\n',
    "crates/b/Cargo.toml": '[dependencies]\na = { path = "../a" }\n',
    "package.json": '{\n"dependencies": {\n"acme/tooling": "github:acme/tooling#main",\n"short": "acme/short",\n"ordinary": "~1.0.0",\n"bad": "github:acme/nope#../main"\n}\n}\n',
    "pyproject.toml": '[project]\ndependencies = ["acme-pkg @ git+https://github.com/acme/acme-pkg.git@v2", "other @ git+https://gitlab.com/acme/other.git"]\n',
    "requirements-dev.txt": '-e git+https://github.com/acme/dev-pkg.git#egg=something-else\ngit+https://github.com/acme/no-egg.git\n-e git+https://secret123@github.com/acme/private.git\ngit+https://github.com/acme/private.git?auth=secret456\n',
  });
  const {dependencies: deps} = JSON.parse(execFileSync(process.execPath, [cli, "scan", "--include-dependencies", root],
    {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  const edgeTo = repo => deps.edges.find(e => dest(deps, e).repo === repo);
  const cargo = edgeTo("acme/foo");
  assert.equal(cargo.declared, "https://github.com/acme/foo");
  assert.equal(cargo.identity.source, "cargo-git");
  assert.deepEqual([cargo.branch, cargo.rev, cargo.tag, cargo.sites[0].line], ["main", "abcd", "v1", 6]);
  assert.equal(edgeTo("acme/tooling").identity.source, "npm-github-shorthand");
  assert.equal(edgeTo("acme/tooling").ref, "main");
  assert.equal(edgeTo("acme/short").identity.source, "npm-github-shorthand");
  assert.equal(edgeTo("acme/acme-pkg").identity.source, "pep508-direct");
  assert.equal(edgeTo("acme/acme-pkg").ref, "v2");
  assert.equal(edgeTo("acme/dev-pkg").identity.source, "pip-vcs");
  assert.equal(edgeTo("acme/dev-pkg").eggMismatch, true);
  assert.equal(edgeTo("acme/no-egg").identity.source, "pip-vcs");
  assert.equal(edgeTo("acme/no-egg").dependencyClass, "source");
  assert.equal(edgeTo("acme/tooling").dependencyClass, "source");
  assert.equal(edgeTo("acme/nope"), undefined);
  assert.ok(!deps.edges.some(e => e.sites[0]?.file === "crates/b/Cargo.toml"));
  const unresolved = deps.edges.filter(e => e.declared.includes("gitlab.com"));
  assert.equal(unresolved.length, 2);
  assert.ok(unresolved.every(e => dest(deps, e).repo === null));
  assert.equal(deps.edges.find(e => e.declared === "ordinary").version, "~1.0.0");
  assert.doesNotMatch(JSON.stringify(deps), /secret123|secret456/u);
  cites(root, deps.edges);
});

test("CLI and MCP never join a declared-only submodule when the matching repo is present", t => {
  const module = name => `[submodule "${name}"]\n path = modules/${name}\n url = https://github.com/team/${name}.git\n`;
  const root = fixture(t, {
    "app/.gitmodules": module("linked") + module("old") + " branch = release\n",
    "app/package.json": '{"name":"fixture-app"}',
    "app/modules/old/notes.txt": "An ordinary tracked directory, not a Gitlink.\n",
    "linked/package.json": '{"name":"fixture-linked"}',
    "old/package.json": '{"name":"fixture-old"}',
  });
  for (const repo of ["app", "linked", "old"]) {
    const checkout = join(root, repo);
    git(checkout, "init", "--quiet", "--template=");
    git(checkout, "add", "--", ".");
    if (repo !== "app") git(checkout, "-c", "commit.gpgsign=false", "commit", "-qm", "fixture repository");
  }
  const app = join(root, "app");
  const linkedRevision = git(join(root, "linked"), "rev-parse", "HEAD");
  execFileSync("git", ["-C", app, "update-index", "--index-info"],
    {input: `160000 ${linkedRevision}\tmodules/linked\n`});
  git(app, "-c", "commit.gpgsign=false", "commit", "-qm", "pin linked module");
  mkdirSync(join(app, "modules", "linked")); // Valid but uninitialized.
  const map = { schemaVersion: 1, entries: { "https://github.com/team/old.git": { repo: "team/old" } } };
  const mapping = join(root, "compat-map.json");
  const inventory = join(root, "inventory.json");
  const snapshot = join(root, "scan-org.json");
  writeFileSync(mapping, JSON.stringify(map));
  writeFileSync(inventory, JSON.stringify({
    version: 1, dependencyMap: map,
    repositories: ["app", "linked", "old"].map(name => ({
      repo: "team/" + name, checkout: name, revision: git(join(root, name), "rev-parse", "HEAD"),
    })),
  }));
  const run = (args, input) => JSON.parse(execFileSync(process.execPath, [cli, ...args],
    { input, encoding: "utf8", stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] }));
  const spec = run(["scan", app, "--include-dependencies", "--dependency-map", mapping, "--json"]);
  const {dependencies: deps} = spec;
  const linked = deps.edges.find(edge => edge.path === "modules/linked");
  const stale = deps.edges.find(edge => edge.path === "modules/old");
  assert.equal(dest(deps, linked).repo, "team/linked");
  assert.equal(linked.revision, linkedRevision);
  assert.equal(linked.hasWorkingTree, false);
  assert.equal(dest(deps, stale).repo, null);
  assert.equal(stale.revision, null);
  assert.deepEqual(stale.identity, {source: "unresolved", confidence: "none", match: null,
    reason: "gitmodules-entry-without-gitlink"});
  assert.equal(stale.declared, "https://github.com/team/old.git");
  assert.equal(stale.branch, "release");
  assert.equal(stale.hasWorkingTree, false);
  assert.deepEqual(stale.sites.map(s => s.line), [5, 6, 7]);
  cites(app, deps.edges);

  const joined = run(["scan-org", "--inventory", inventory, "--json"]);
  assert.deepEqual(joined.org.edges.filter(e => e.kind === "submodule").map(e => [e.from, e.to, e.joinStatus]),
    [["team/app", "team/linked", "joined"]]);
  const unresolved = joined.org.unmatched.filter(row => row.kind === "submodule");
  assert.deepEqual(unresolved.map(row => [row.path, row.evidenceReason]),
    [["modules/old", "gitmodules-entry-without-gitlink"]]);
  assert.deepEqual(unresolved[0].sites.map(site => site.line), [5, 6, 7]);
  assert.equal(joined.org.repos.length, 3);
  assert.ok(unresolved[0].sites.every(site => !site.identityVerified));
  writeFileSync(snapshot, JSON.stringify(joined));
  const replay = (method, params) => {
    const input = JSON.stringify({jsonrpc: "2.0", id: 1, method, params}) + "\n";
    const rpc = run(["mcp", "--read-only", "--spec", snapshot], input);
    assert.equal(rpc.id, 1);
    assert.ok(rpc.result && !rpc.result.isError, JSON.stringify(rpc));
    return rpc.result;
  };
  const resource = replay("resources/read", {uri: "infra://organization-dependencies/topology-organization.json"});
  assert.deepEqual(JSON.parse(resource.contents[0].text), joined.environments.organization);
  const byRepo = new Map(joined.environments.organization.nodes.map(n => [n.repo, n.id]));
  for (const [repo, found] of [["team/linked", true], ["team/old", false]]) {
    const args = {from: byRepo.get("team/app"), to: byRepo.get(repo), view: "organization"};
    const path = run(["path", "--spec", snapshot, "--from", args.from, "--to", args.to, "--view", args.view]);
    assert.equal(path.found, found);
    const call = replay("tools/call", {name: "infra_path", arguments: args});
    assert.deepEqual(JSON.parse(call.content[0].text), path);
  }
});
