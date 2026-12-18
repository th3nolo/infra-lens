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

test("committed gitlinks include empty, declared-only, and unpaired submodules without fetching", t => {
  const root = fixture(t, {
    ".gitmodules": '[submodule "llvm"]\n path = src/llvm-project\n url = https://github.com/rust-lang/llvm-project.git\n branch = stable\n[submodule "cargo"]\n path = src/tools/cargo\n url = ssh://git@github.com/rust-lang/cargo.git\n[submodule "other"]\n path = src/relative\n url = ../sibling\n',
  });
  git(root, "init", "--quiet");
  git(root, "add", ".gitmodules");
  for (const p of ["src/llvm-project", "src/unpaired"]) git(root, "update-index", "--add", "--cacheinfo", "160000," + full + "," + p);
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
  assert.equal(byPath("tools/cargo").revision, null);
  assert.equal(dest(deps, byPath("relative")).repo, null);
  assert.equal(byPath("unpaired").identity.reason, "gitlink-without-gitmodules-entry");
  assert.equal(byPath("unpaired").revision, full);
  assert.deepEqual(byPath("unpaired").sites, []);
  cites(root, deps.edges);
  writeFileSync(join(root, ".gitmodules"), "# dirty\n");
  const dirty = scanRepository(root, "rust", "rust-lang", {includeDependencies: true});
  assert.equal(dirty.scanMeta.commitSha, null);
  assert.equal(dirty.dependencies.gitlinks, "unavailable");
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
