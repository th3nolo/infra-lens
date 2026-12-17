import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { diffSpecs, estimateCost, exportMarkdown, simulateCapacity } from "../src/core.mjs";
import { buildResources } from "../src/mcp-server.mjs";
import { scanRepository } from "../src/scanner.mjs";
import { createBuildOverview } from "../src/build-overview.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const cli = "infra-lens/bin/infra-lens.mjs";
const validator = ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs";
const action = ".github/actions/infra-diff/run.mjs";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "infra-lens-coverage-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result;
}

test("native extensions, line evidence and negative controls", (t) => {
  const extensions = ["c", "h", "cc", "cpp", "cxx", "hpp", "hxx", "hh", "inl", "S", "s", "asm", "m"];
  const files = Object.fromEntries(extensions.map((ext, i) => [`src/unit${i}.${ext}`, ""]));
  files["src/unit0.c"] = [
    "/* strcpy(buffer, input);",
    "   gets(buffer); */",
    'const char *s = "system(command)";',
    "char *strcpy(char *, const char *);",
    "void example(char *out, char *in, size_t len) {",
    "  strcpy(out, in);",
    "  strcat(out, in);",
    '  sprintf(out, "%s", in);',
    "  gets(out);",
    "  system(in);",
    '  popen(in, "r");',
    "  char *p = malloc(len);",
    "  p[0] = 0;",
    "  char *q = calloc(1, len);",
    "  memset(q, 0, len);",
    "  memcpy(out, value(in, 1), len);",
    "  memcpy(out, in, 12);",
    "  memcpy(out, in, sizeof(out));",
    "  char *checked = malloc(len);",
    "  if (!checked) return;",
    "  checked[0] = 0;",
    "  // strcpy(out, in);",
    "}",
  ].join("\r\n");
  const spec = scanRepository(fixture(t, files));
  assert.deepEqual(spec.project.languageStats, { C: 2, "C++": 7, Assembly: 3, "Objective-C": 1 });
  assert.deepEqual(spec.project.coverage.analyzed, Object.keys(files).sort());
  const expected = ["strcpy", "strcat", "sprintf", "gets", "system", "popen", "malloc", "calloc", "memcpy"];
  assert.deepEqual(spec.findings.map((f) => f.evidence.detail), expected.map((api) => api + "()"));
  assert.deepEqual(spec.findings.map((f) => f.file), [6, 7, 8, 9, 10, 11, 12, 14, 16].map((n) => `src/unit0.c:${n}`));
  for (const f of spec.findings) {
    assert.equal(f.evidence.kind, "present");
    assert.equal(f.file, `${f.evidence.file}:${f.evidence.line}`);
    assert.deepEqual(f.nodeIds, [spec.defaultNode]);
  }
});

test("literal build rules, includes and configuration names retain line numbers", (t) => {
  const dir = fixture(t, {
    "Makefile": "all:\n\t$(CC) -o app src/main.c\n",
    "Kbuild": 'obj-y += src/ \\\n  drivers/\nobj-$(CONFIG_SOUND) += sound/\nsubdir-y += lib\nsubdir-$(CONFIG_VIDEO) += video/\n',
    "Kbuild.include": "obj-m += init.o\n",
    "Kconfig": 'menuconfig CORE\nsource "src/Kconfig"\n',
    "src/Kconfig": "config NETWORK\n",
    "src/Makefile": "include $(srctree)/Kbuild.include\nobj-m += main.o\nlib-y += util.o\n",
    "init.S": "nop\n",
    "src/main.c": "int main(void) { return 0; }\n",
    "src/util.c": "int value(void) { return 1; }\n",
    "drivers/x.cc": "", "lib/y.c": "", "sound/z.c": "", "video/video.asm": "",
  });
  const spec = scanRepository(dir, "build");
  const { nodes, edges } = spec.environments.detected;
  const byDir = new Map(nodes.map((n) => [n.location, n]));
  assert.equal(byDir.size, 6);
  assert.equal(nodes.length, byDir.size);
  assert.ok(byDir.get(".").declarations.some((d) => d.name === "CORE" && d.file === "Kconfig:1"));
  assert.ok(byDir.get(".").declarations.some((d) => d.name === "all" && d.file === "Makefile:1"));
  assert.ok(byDir.get("src").declarations.some((d) => d.name === "NETWORK" && d.file === "src/Kconfig:1"));
  for (const [from, to, file] of [
    [".", "src", "Kbuild:1"], [".", "drivers", "Kbuild:2"], [".", "sound", "Kbuild:3"],
    [".", "lib", "Kbuild:4"], [".", "video", "Kbuild:5"], [".", "src", "Kconfig:2"],
    [".", "src", "Makefile:2"], ["src", ".", "src/Makefile:1"], [".", ".", "Kbuild.include:1"],
    ["src", "src", "src/Makefile:2"], ["src", "src", "src/Makefile:3"],
  ]) {
    assert.ok(edges.some((e) => e.from === byDir.get(from).id && e.to === byDir.get(to).id && e.file === file), file);
  }
  const tmp = fixture(t, { "build.json": JSON.stringify(spec) });
  run([validator, join(tmp, "build.json"), "--strict"]);

  writeFileSync(join(dir, "src/Makefile"), "include $(srctree)/Kbuild.include\nlib-y += util.o\n");
  const delta = diffSpecs(spec, scanRepository(dir, "build"));
  assert.deepEqual(delta.removedEdges.map((e) => e.label), ["obj-m main.o"]);
  assert.equal(delta.addedEdges.length, 0);
});

test("large sources, skipped paths, ignored subtrees and cycles reconcile on CLI and MCP", (t) => {
  const root = fixture(t, {
    "src/main.c": " ".repeat(530 * 1024) + "\nvoid copy(char *a, char *b) { strcpy(a, b); }\n",
    "src/empty.h": "", "src/binary.c": Buffer.from([0, 1]), "tools/gen.py": "print('ok')",
    "node_modules/inner/nested.js": "ignored", "build/generated.c": "ignored", "README.md": "# Notes",
  });
  symlinkSync(root, join(root, "loop"), process.platform === "win32" ? "junction" : "dir");
  const result = run([cli, "scan", root]);
  const spec = JSON.parse(result.stdout);
  const cov = spec.project.coverage;
  assert.equal(cov.total, 8);
  assert.deepEqual(cov.analyzed, ["src/empty.h", "src/main.c", "tools/gen.py"]);
  assert.deepEqual(Object.fromEntries(cov.skipped.map(({ path, reason }) => [path, reason])), {
    "src/binary.c": "binary", "node_modules/inner/nested.js": "ignored", "build/generated.c": "ignored",
    "loop": "symlink", "README.md": "unsupported",
  });
  assert.equal(spec.findings[0].file, "src/main.c:2");
  assert.match(result.stderr.trim(), /^infra-lens: skipped 5 of 8 files .*$/);
  for (const text of [spec.project.subtitle, spec.environments.detected.bannerText, spec.decisionRationale[0].why[0], exportMarkdown(spec)]) {
    assert.match(text, /Analyzed 3 of 8 files \(5 skipped/);
  }
  const resource = buildResources(spec).find((r) => r.uri.endsWith("/coverage.json"));
  assert.deepEqual(JSON.parse(resource.read()), cov);
  const out = join(fixture(t, {}), "spec.json");
  assert.match(run([cli, "scan", root, "--out", out]).stdout, /Analyzed 3 of 8 files \(5 skipped/);
});

test("tooling is covered but cannot supply a product, a server, or a deploy manifest", (t) => {
  const files = {
    "Documentation/sphinx/requirements.txt": "fastapi\n",
    "docs/k8s.yaml": "kind: Deployment\n",
    "scripts/run.ts": "import express from 'express';",
    "examples/deploy.tf": "resource foo {}",
    "fixtures/docker-compose.yml": "services: {}",
    "test/server.js": "http.createServer()",
    "tests/router.py": "import flask",
    "__tests__/api.ts": 'const mcp = new StdioServerTransport();',
    ".agents/sample/package.json": '{"name":"helper","bin":"cli.js"}',
    "infra-lens/src/server.js": "http.createServer()",
    "tools/gen.py": "print('ok')",
  };
  const dir = fixture(t, files);
  const tools = scanRepository(dir);
  assert.deepEqual(tools.project.coverage.analyzed, Object.keys(files).sort());
  assert.equal(tools.project.kind, "unknown");
  assert.match(tools.project.kindSignal, /insufficient evidence/);
  assert.deepEqual(tools.project.repos, []);
  assert.deepEqual(tools.project.languageStats, {});
  assert.equal(tools.evidence.deployManifest, false);
  assert.equal(tools.evidence.httpServer, false);
  assert.equal(tools.evidence.iac, false);

  const main = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`src/part${i}.c`, "int part;"]));
  const spec = scanRepository(fixture(t, {
    ...main, ...files, "utils/validator/requirements.txt": "fastapi\n", "utils/validator/helper.py": "print('ok')",
  }));
  assert.equal(spec.project.stack, "C");
  assert.equal(spec.project.kind, "library");
  assert.match(spec.project.kindSignal, /src\/part\d+\.c/);
  assert.equal(spec.project.languageStats.Python, undefined);
  assert.ok(spec.project.coverage.analyzed.includes("utils/validator/helper.py"));
  assert.ok(spec.project.repos.some((r) => r.location === "utils/validator"));
  assert.equal(spec.project.repos[0].location, "src");
  assert.equal(spec.evidence.httpServer, false);
});

test("tracked files override ambiguous directory names, without reading untracked build outputs", (t) => {
  const tree = {
    "build/src/generated.c": "", "target/out.h": "", "vendor/extra.h": "",
    "build/src/checked.c": "", "target/checked.h": "", "vendor/checked.h": "",
    "node_modules/helper/src/bundled.js": "",
  };
  const root = fixture(t, tree);
  const git = (...args) => {
    const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "--quiet");
  git("add", "-f", "--", "build/src/checked.c", "target/checked.h", "vendor/checked.h", "node_modules/helper/src/bundled.js");
  const { project } = scanRepository(root);
  assert.deepEqual(project.coverage.analyzed, ["build/src/checked.c", "target/checked.h", "vendor/checked.h"]);
  assert.equal(project.languageStats.C, 3);
  assert.ok(project.coverage.skipped.filter(x => x.path in tree).every(x => x.reason === "ignored"));

  writeFileSync(join(root, "target/Kbuild"), "obj-y += added.o\n");
  git("add", "-f", "--", "target/Kbuild");
  writeFileSync(join(root, "target/added.c"), "");
  writeFileSync(join(root, "target/added.h"), "");
  const next = scanRepository(root);
  assert.equal(next.environments.detected.edges[0].source, "target/added.c");
  assert.ok(next.project.coverage.skipped.some(x => x.path === "target/added.h" && x.reason === "ignored"));
});

test("source archives recover Kbuild subtrees, including headers and tooling, without promoting outputs", (t) => {
  const archive = {
    "Kbuild": "obj-y += drivers/\n",
    "drivers/Makefile": "obj-$(CONFIG_PLUGIN) += target/\n",
    "drivers/Kconfig": 'source "drivers/target/Kconfig"\n',
    "drivers/target/Kconfig": "config PLUGIN\n",
    "drivers/target/Makefile": "obj-y += core.o\n",
    "drivers/target/core.c": "", "drivers/nvme/target/host.c": "",
    "include/target/device.h": "", "arch/abi/vendor/header.h": "", "tools/build/tool.c": "",
    "build/generated.c": "", "target/release/cache.o": "", "node_modules/build/shim.c": "",
  };
  const spec = scanRepository(fixture(t, archive));
  const cov = spec.project.coverage;
  const ignored = ["build/generated.c", "node_modules/build/shim.c", "target/release/cache.o"];
  assert.deepEqual(cov.skipped.map(x => x.path), ignored);
  assert.deepEqual(cov.analyzed, Object.keys(archive).filter(p => !ignored.includes(p)).sort());
  assert.equal(spec.project.languageStats.C, 4);
  assert.deepEqual(spec.evidence.unresolvedBuildReferences, []);
  const { nodes, edges } = spec.environments.detected;
  const module = nodes.find(n => n.location === "drivers/target");
  assert.ok(module);
  assert.deepEqual(edges.filter(e => e.to === module.id).map(e => e.file).sort(),
    ["drivers/Kconfig:1", "drivers/Makefile:1", "drivers/target/Makefile:1"]);
});

test("literal inputs override ambiguous root names without admitting unrelated build trees", (t) => {
  const project = {
    Kbuild: "obj-y += target/ build/ vendor/ utils/\n",
    "target/main.c": "", "build/main.c": "", "vendor/main.c": "",
    "utils/Kbuild": "obj-y += x.o\n", "utils/x.c": "",
    "utils/check/requirements.txt": "redis\n",
  };
  const spec = scanRepository(fixture(t, project));
  assert.deepEqual(spec.project.languageStats, { C: 4 });
  assert.equal(spec.evidence.datastore, false);
  assert.equal(spec.environments.detected.edges.length, 5);
  assert.deepEqual(spec.evidence.unresolvedBuildReferences, []);
  const generated = {
    "build/Makefile": "# CMAKE generated file: DO NOT EDIT!\n",
    "build/CMakeFiles/3.0/CompilerIdC/CMakeCCompilerId.c": "",
    "pkg/target/debug/build/sys/out/generated.h": "", "module/build/generated.c": "",
    "vendor/unrelated.c": "",
  };
  const ordinary = scanRepository(fixture(t, {
    Makefile: "app:\n\t$(CC) -o app vendor/lib.c\n", "vendor/lib.c": "", ...generated,
  }));
  assert.deepEqual(ordinary.project.coverage.analyzed, ["Makefile", "vendor/lib.c"]);
  assert.deepEqual(ordinary.project.coverage.skipped.map(s => s.path), Object.keys(generated).sort());
  assert.equal(ordinary.environments.detected.edges[0].source, "vendor/lib.c");
});

test("workspace declarations preserve named utility packages without promoting nested helper manifests", (t) => {
  const spec = scanRepository(fixture(t, {
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["utils/*"] }),
    "utils/client/package.json": JSON.stringify({ name: "client" }),
    "utils/client/src/main.ts": "export const x = 1;",
    "apps/cache/util/check/compose.yaml": "services:\n  redis:\n    image: redis\n",
  }));
  assert.equal(spec.project.languageStats["Node/TS"], 1);
  assert.ok(spec.project.repos.some(r => r.location === "utils/client" && !r.tooling));
  assert.equal(spec.evidence.datastore, false);
  assert.equal(spec.evidence.deployManifest, false);
});

test("utility packages retain inventory but cannot invent deployment, service or queue signals", (t) => {
  const helpers = {
    "utils/check/requirements.txt": "redis==4.5.1\nfastapi\n",
    "utils/check/validator.py": "import fastapi\n",
    "utils/format.rb": "", "utils/tool.c": "", "util/helper.js": "http.createServer();",
    "utils/compose.yaml": "services:\n  redis:\n    image: redis\n",
    "utils/worker.tf": "postgres", "utils/nginx.conf": "server {}",
    "utils/Kbuild": "obj-y += tool.o\n",
    "utils/.github/workflows/check.yml": "jobs: {}",
  };
  const src = { "src/server.c": "", "src/server.h": "", "Makefile": "all: src/server.c\n" };
  const spec = scanRepository(fixture(t, { ...src, ...helpers }), "cache");
  assert.deepEqual(spec.project.languageStats, { C: 2 });
  assert.equal(spec.project.stack, "C");
  assert.match(spec.project.kindSignal, /src\/server\.[ch]/);
  assert.deepEqual(spec.project.coverage.analyzed, Object.keys({ ...src, ...helpers }).sort());
  assert.ok(spec.project.repos.some(r => r.location === "utils/check" && r.tooling));
  assert.deepEqual(spec.environments.detected.nodes.map(n => n.location).sort(), [".", "src"]);
  for (const key of ["httpServer", "ci", "iac", "deployManifest", "datastore"]) assert.equal(spec.evidence[key], false);
  assert.doesNotMatch(exportMarkdown(spec), /Redis \/ Valkey|Async Queue/);
  const real = scanRepository(fixture(t, { ...helpers, "src/utils/handler.py": "import fastapi", "requirements.txt": "redis\n" }));
  assert.equal(real.evidence.httpServer, true);
  assert.deepEqual(real.environments.detected.nodes.find(n => n.id === "queue-redis").files, ["requirements.txt"]);
  const only = scanRepository(fixture(t, helpers));
  assert.equal(only.project.kind, "unknown");
  assert.deepEqual(only.environments.detected.nodes, []);
});

test("logical make lines keep assignment provenance, composite links and physical citations", (t) => {
  const makefile = [
    "obj-$(CONFIG_A) += group.o \\",
    "\t entry.o",
    "group-y := a.o \\",
    "\tb.o",
    "group-$(CONFIG_SUB) += sub/c.o",
    "group-objs += extra.o",
    "TRE_OBJ = lib/x.o \\",
    "\tlib/y.o",
    "CFLAGS += -include \\",
    "\t$(srctree)/include/config.h",
    "all: entry.o \\",
    "\tsub/c.o",
    "\t$(CC) entry.o \\",
    "\t  a.o -o app",
    "obj-y += missing.o",
  ].join("\r\n");
  const sources = ["entry", "a", "b", "extra", "sub/c", "lib/x", "lib/y"];
  const files = Object.fromEntries(sources.map(n => [n + ".c", ""]));
  const spec = scanRepository(fixture(t, { ...files, Makefile: makefile, "include/config.h": "" }));
  const { edges } = spec.environments.detected;
  const at = (n) => edges.find(e => e.file === "Makefile:" + n);
  assert.deepEqual(spec.evidence.unresolvedBuildReferences.map(e => e.target), ["missing.o"]);
  assert.equal(at(1).target, "group.o");
  assert.deepEqual(at(1).definitions, ["Makefile:3", "Makefile:5", "Makefile:6"]);
  assert.equal(at(2).kind, "obj-$(CONFIG_A)");
  for (const n of [3, 4, 5, 6]) {
    assert.equal(at(n).kind, "component");
    assert.equal(at(n).object, "group.o");
  }
  assert.equal(at(4).source, "b.c");
  assert.equal(at(5).source, "sub/c.c");
  assert.equal(at(5).variable, "group-$(CONFIG_SUB)");
  for (const n of [7, 8]) {
    assert.equal(at(n).kind, "assignment");
    assert.equal(at(n).variable, "TRE_OBJ");
  }
  assert.equal(at(10), undefined);
  assert.equal(at(12).kind, "prerequisite");
  assert.deepEqual(edges.filter(e => e.kind === "recipe").map(e => e.file), ["Makefile:13", "Makefile:14"]);
  assert.equal(edges.length, 12);
  const dir = fixture(t, { "build.json": JSON.stringify(spec) });
  run([validator, join(dir, "build.json"), "--strict"]);
});

test("conditional recipes retain their context and opaque Make expansions stay opaque", (t) => {
  const make = [
    "CFLAGS += -Wall \\   ",
    "obj-y += net/core.o xflags.o",
    "net/core-y := net/a.o $(if $(CONFIG_B), \\",
    "\tb.o c.o) net/d.o",
    "xflags-y := flag.o",
    "app: CFLAGS += -include \\",
    "\tsrc/config.h",
    "app: flag.o",
    "ifeq ($(BUILD),enabled)",
    "\tCC=gcc $(MAKE) net/a.o",
    "\t$(CC) net/d.o",
    "else",
    "\t$(CC) b.c",
    "endif",
  ].join("\n");
  const spec = scanRepository(fixture(t, {
    Makefile: make, "net/a.c": "", "net/d.c": "", "flag.c": "", "src/config.h": "", "b.c": "", "c.c": "",
    Kconfig: 'source \\\n  "net/Kconfig"\n', "net/Kconfig": "config ENABLED\n",
  }));
  const { edges } = spec.environments.detected;
  assert.deepEqual(edges.filter(e => e.kind === "component").map(e => e.target), ["net/a.o", "net/d.o", "flag.o"]);
  assert.deepEqual(edges.filter(e => e.kind === "recipe").map(e => e.file), ["Makefile:10", "Makefile:11", "Makefile:13"]);
  assert.deepEqual(edges.filter(e => e.kind === "prerequisite").map(e => e.target), ["flag.o"]);
  assert.deepEqual(edges.find(e => e.target === "net/core.o").definitions, ["Makefile:3"]);
  assert.equal(edges.find(e => e.kind === "source").file, "Kconfig:2");
  assert.deepEqual(spec.evidence.unresolvedBuildReferences, []);
});

test("literal object lists retain arbitrary variable names without turning compiler options into dependencies", (t) => {
  const make = [
    "CORE_O = base.o \\",
    "\tcore.o",
    "LIB_O = lib.o",
    "BASICS := base.o \\",
    "\tlib.o",
    "src-plat-$(CONFIG_ARM) += boot.S \\",
    "\tlib.c",
    "GEN_DEFINITIONS = include/options.h",
    "KBUILD_CFLAGS += -include \\",
    "\tinclude/options.h",
    "ccflags-y += -DLOCAL -include base.o",
    "LDOPTS := -Ldir lib.o",
    "UNEXPANDED = $(if $(CONFIG_X), core.o lib.o)",
  ].join("\n");
  const spec = scanRepository(fixture(t, {
    Makefile: make, "base.c": "", "core.c": "", "lib.c": "", "boot.S": "", "include/options.h": "",
  }));
  const edges = spec.environments.detected.edges;
  assert.deepEqual(edges.map(e => e.variable),
    ["CORE_O", "CORE_O", "LIB_O", "BASICS", "BASICS", "src-plat-$(CONFIG_ARM)", "src-plat-$(CONFIG_ARM)", "GEN_DEFINITIONS"]);
  assert.ok(edges.every((e, i) => e.file === "Makefile:" + (i + 1) && e.kind === "assignment" && e.source));
  assert.deepEqual(spec.evidence.unresolvedBuildReferences, []);
});

test("literal Make and Kconfig fragments resolve from inventory once, including cycles and ambiguous paths", (t) => {
  const inputs = {
    Makefile: "include modules/manifest.mk\ninclude build/make/rules.make\ninclude $(srctree)/scripts/Makefile.rules\n",
    Kconfig: 'source "arch/Kconfig-nommu"\n',
    "modules/manifest.mk": "include ../build/make/rules.make\nLIB_O = cache.o\n",
    "modules/cache.c": "",
    "build/make/rules.make": "include ../../modules/manifest.mk\n",
    "scripts/Makefile.rules": "include missing.mk\ninclude scripts/Kbuild.include\n",
    "scripts/Kbuild.include": "include scripts/Makefile.rules\n",
    "scripts/other/Makefile": "obj-y += absent.o\n",
    "scripts/requirements.txt": "redis\n",
    "arch/Kconfig-nommu": 'rsource "Kconfig.debug"\n',
    "arch/Kconfig.debug": 'config DEBUG\nsource "arch/Kconfig-nommu"\n',
  };
  const unrelated = {
    "unrelated.mk": "include modules/manifest.mk\n",
    "build/untouched.make": "obj-y += modules/cache.o\n",
    "arch/Kconfig.unused": "config OTHER\n",
  };
  const spec = scanRepository(fixture(t, { ...inputs, ...unrelated }));
  const cov = spec.project.coverage;
  assert.deepEqual(cov.analyzed, Object.keys(inputs).sort());
  assert.deepEqual(cov.skipped.map(x => x.path), Object.keys(unrelated).sort());
  assert.deepEqual(spec.evidence.unresolvedBuildReferences.map(e => e.target), ["missing.mk"]);
  const { nodes, edges } = spec.environments.detected;
  assert.ok(nodes.some(n => n.declarations.some(d => d.name === "DEBUG" && d.file === "arch/Kconfig.debug:1")));
  assert.equal(edges.filter(e => e.source === "build/make/rules.make").length, 2);
  assert.equal(edges.filter(e => e.source === "modules/cache.c").length, 1);
  assert.equal(edges.filter(e => e.source === "scripts/Makefile.rules").length, 2);
  assert.equal(edges.filter(e => e.source === "scripts/Kbuild.include").length, 1);
  assert.equal(edges.length, 11);
  assert.equal(spec.evidence.datastore, false);
  assert.ok(!nodes.some(n => n.location === "scripts/other"));
  const dir = fixture(t, { "fragments.json": JSON.stringify(spec) });
  run([validator, join(dir, "fragments.json"), "--strict"]);
});

test("object groups take precedence over variable name hints and includes choose one build file", (t) => {
  const spec = scanRepository(fixture(t, {
    Kbuild: [
      "obj-y += net-options.o src-driver.o",
      "net-options-y := base.o core.o",
      "src-driver-y := core.o",
      "ccflags-y += -include base.o",
      "subdir-ccflags-y += -include core.o",
      "include scripts/Makefile.rules",
    ].join("\n"),
    "base.c": "", "core.c": "",
    Makefile: "all:\n",
    "scripts/Makefile.rules": "include Makefile\n",
    "scripts/Makefile": "include ghost.mk\n",
  }));
  const { edges } = spec.environments.detected;
  assert.deepEqual(spec.evidence.unresolvedBuildReferences, []);
  assert.deepEqual(edges.find(e => e.target === "net-options.o").definitions, ["Kbuild:2"]);
  assert.deepEqual(edges.find(e => e.target === "src-driver.o").definitions, ["Kbuild:3"]);
  assert.equal(edges.filter(e => e.kind === "component").length, 3);
  assert.equal(edges.filter(e => e.kind === "include").length, 2);
  assert.equal(edges.find(e => e.target === "Makefile").source, "Makefile");
  assert.equal(edges.length, 7);
});

test("paged subsystem view preserves the full graph and exposes every module and reference", (t) => {
  const files = { Kbuild: "obj-y += drivers/ lib/\n", "lib/k.c": "",
    "drivers/Kbuild": "obj-y += net/ \\\n\ttarget/\n", "drivers/target/queue.c": "",
    "drivers/net/Kbuild": "obj-y += rx.o tx.o\n", "drivers/net/rx.c": "", "drivers/net/tx.c": "",
    ".github/workflows/ci.yml": "jobs: {}\n",
  };
  for (let i = 0; i < 22; i++) {
    files["toolshed/sub" + i + "/x.c"] = "";
    files["pkg" + i + "/task.c"] = "";
    files.Kbuild += "obj-y += pkg" + i + "/\n";
  }
  const spec = scanRepository(fixture(t, files), "fixture");
  const env = spec.environments.detected;
  const before = JSON.stringify(env);
  const index = createBuildOverview(env, spec.project.name);
  const top = index.page();
  assert.equal(top.focus.node.location, ".");
  assert.equal(index.byNode.get(spec.defaultNode).path, "drivers/net");
  assert.equal(top.focus.count, env.nodes.length);
  assert.equal(top.diagram.nodes.length, 9);
  assert.ok(top.children.pages > 1);
  assert.equal(top.sections.outgoing.length, 24);
  assert.equal(top.sections.incoming.length, 0);
  assert.equal(top.references.pages, 3);
  assert.equal(index.page({ referencePage: 2 }).references.items.length, 8);
  const visited = new Set(), refs = new Set(), pending = [index.root];
  while (pending.length) {
    const folder = pending.pop();
    const page = index.page({ focus: folder.key });
    if (folder.node) {
      visited.add(folder.node.id);
      for (const { edge } of [...page.sections.local, ...page.sections.outgoing]) refs.add(edge);
    }
    if (!folder.children.length) continue;
    for (let n = 0; n < page.children.pages; n++) {
      const next = index.page({ focus: folder.key, page: n });
      assert.ok(next.diagram.nodes.length <= 9);
      assert.ok(Number(next.diagram.viewBox.split(" ")[3]) <= 440);
      assert.ok(next.diagram.edges.every(e => e.from !== e.to));
      pending.push(...next.children.items);
    }
  }
  assert.equal(visited.size, env.nodes.length);
  assert.ok(env.edges.every(e => refs.has(e)));
  const exact = index.page({ query: "DRIVERS/NET" });
  assert.equal(exact.children.total, 1);
  const leaf = index.page({ focus: exact.children.items[0].key, section: "local" });
  assert.deepEqual(leaf.trail.map(p => p.path), [".", "drivers", "drivers/net"]);
  assert.deepEqual(leaf.references.items.map(x => x.edge.target), ["rx.o", "tx.o"]);
  assert.equal(leaf.sections.incoming.length, 2); // parent Kbuild and CI
  assert.equal(leaf.diagram.edges[0].count, 1);
  const plain = index.page({ query: "toolshed" }).children.items.find(x => x.path === "toolshed");
  assert.equal(plain.node, undefined);
  assert.equal(index.page({ focus: plain.key }).children.total, 22);
  assert.equal(JSON.stringify(env), before);
  assert.equal(createBuildOverview({ nodes: [], edges: [] }, "empty"), null);
});

test("a directory without a root module stays navigable without inventing deployment edges", (t) => {
  const files = { "src/Makefile": "" };
  for (let i = 0; i < 41; i++) {
    files["src/Makefile"] += "obj-y += f" + i + ".o\n";
    files["src/f" + i + ".c"] = "";
  }
  const spec = scanRepository(fixture(t, files));
  const env = spec.environments.detected;
  const index = createBuildOverview(env, "standalone", "es");
  assert.equal(index.root.node, undefined);
  assert.equal(index.page().diagram.nodes.length, 2);
  assert.deepEqual(index.page().diagram.edges, []);
  const child = index.page({ focus: env.nodes[0].id, referencePage: 5 });
  assert.equal(child.references.items.length, 1);
  assert.equal(child.references.items[0].edge.file, "src/Makefile:41");
  assert.equal(child.references.items[0].edge.source, "src/f40.c");
  assert.equal(child.sections.local.length, 41);
  assert.equal(child.children.total, 0);
});

test("impact uses actual endpoints, while the overview groups paths and lists Kconfig citations", (t) => {
  const files = {
    Kbuild: "obj-y += drivers/net/\n", "drivers/main.c": "", "drivers/net/a.c": "",
    "drivers/Kconfig": "config CORE\nconfig TRACE\nconfig MODE\n",
    "drivers/net/Kbuild": Array(10).fill("obj-y += a.o").join("\n"),
  };
  const env = scanRepository(fixture(t, files)).environments.detected;
  const parent = env.nodes.find(n => n.location === "drivers");
  const net = env.nodes.find(n => n.location === "drivers/net");
  const index = createBuildOverview(env, "demo");
  assert.equal(index.page().diagram.edges[0].to, parent.id);
  const blast = index.page({ connected: true });
  assert.equal(blast.diagram.edges[0].to, net.id);
  assert.equal(blast.children.items[0].node.id, net.id);
  const entries = index.page({ focus: parent.id, section: "declarations" });
  assert.deepEqual(entries.references.items.map(d => d.file),
    ["drivers/Kconfig:1", "drivers/Kconfig:2", "drivers/Kconfig:3"]);
  assert.equal(index.page({ focus: net.id, section: "local" }).references.pages, 2);
});

test("ties stay unknown, the largest package leads and every workspace survives", (t) => {
  const mixed = scanRepository(fixture(t, { "a.js": "", "b.go": "", "c.rs": "" }));
  assert.equal(mixed.project.kind, "unknown");
  assert.match(mixed.project.kindSignal, /insufficient evidence/);
  const files = { "package.json": '{"private":true,"workspaces":["packages/*"]}' };
  for (let i = 0; i < 8; i++) {
    files[`packages/mod-${i}/package.json`] = JSON.stringify({ name: `mod-${i}` });
    files[`packages/mod-${i}/index.js`] = "export const n = 0;";
  }
  files["packages/mod-7/api/routes.js"] = "import express from 'express';";
  const spec = scanRepository(fixture(t, files));
  assert.equal(spec.project.kind, "service");
  assert.equal(spec.project.repos.length, 8);
  assert.equal(spec.defaultNode, "pkg-mod-7");
  assert.equal(spec.views["current-api"].title, "mod-7 Internals");
});

test("L3 uses only the server package's source layers and never fabricates missing ones", (t) => {
  const dir = fixture(t, {
    "app/package.json": '{"name":"orders"}',
    "app/src/main.js": "import express from 'express';\nexpress().listen(3000);",
    "app/src/routes/orders.js": "export function route() {}",
    "app/src/security/README.md": "auth", "app/models/schema.json": "{}",
    "app/docs/api/index.ts": "example", "other/package.json": '{"name":"other"}',
    "other/domain/data.js": "export const x = 1;",
  });
  const spec = scanRepository(dir);
  const view = spec.views["current-api"];
  const ids = new Set(view.nodes.map((n) => n.id));
  assert.ok(ids.has("api-router"));
  assert.ok(!ids.has("auth-mw") && !ids.has("data-repo") && !ids.has("domain-services"));
  for (const n of view.nodes) {
    assert.ok(n.files.length && n.files.every((path) => /^app\/src\/.*\.js$/.test(path)));
  }
  assert.ok(view.edges.every((edge) => ids.has(edge.from) && ids.has(edge.to)));
  assert.match(exportMarkdown(spec), /Not detected.*Auth & Middleware/);
  for (const kind of ["cli", "library", "unknown"]) {
    assert.deepEqual(scanRepository(dir, "orders", "Org", { kind }).views, {});
  }
  const onlyDeploy = scanRepository(fixture(t, { "compose.yaml": "services: {}\n", "src/domain/model.py": "pass\n" }));
  assert.equal(onlyDeploy.evidence.deployManifest, true);
  assert.deepEqual(onlyDeploy.views, {});
  assert.deepEqual(onlyDeploy.flowSteps, {});
});

test("no assumed costs or capacity in simulations, PR reports or the scan, even with CI", (t) => {
  const root = fixture(t, {
    ".github/workflows/ci.yml": "jobs:\n  test: {}\n",
    "main.c": "void test(char *a, char *b) { strcpy(a, b); strcpy(b, a); }",
  });
  const spec = scanRepository(root);
  assert.equal(spec.evidence.ci, true);
  assert.equal(spec.evidence.deployManifest, false);
  assert.equal(spec.findings.length, 2);
  assert.equal(diffSpecs({ ...spec, findings: [] }, spec).newFindings.length, 2);
  assert.equal(simulateCapacity(spec).status, "NOT_ASSESSED");
  assert.equal(estimateCost(spec).status, "NOT_ASSESSED");
  const tmp = fixture(t, { "scan.json": JSON.stringify(spec) });
  const file = join(tmp, "scan.json");
  run([validator, file, "--strict"]);
  for (const mode of [["--base-spec", file], ["--from-env", "detected", "--to-env", "detected"]]) {
    const out = join(tmp, "diff.md");
    run([action, "--head-spec", file, ...mode, "--post-comment", "false", "--out", out]);
    const md = readFileSync(out, "utf8");
    assert.doesNotMatch(md, /undefined|NaN|SAFE|\$0/);
    assert.match(md, /Capacity not assessed/);
    assert.match(md, /Cost not assessed/);
  }
  const example = JSON.parse(readFileSync(join(repo, "infra-lens/examples/acme-saas.json"), "utf8"));
  assert.ok(Number.isFinite(simulateCapacity(example).totalPeak));
  assert.ok(Number.isFinite(estimateCost(example).totalMonthlyUsd));
  assert.match(exportMarkdown(example), /Multi-Cloud Comparison/);
  assert.match(exportMarkdown(example), /Service Account Separation/);
});

test("build citations survive opaque includes and srctree does not fall back to a local path", (t) => {
  const dir = fixture(t, {
    "src/Makefile": "include $(srctree)/mk/Kbuild.include\ninclude $(srctree)/local/Kbuild.include\n",
    "mk/Kbuild.include": "ccflags-y := -DLOCAL\n",
    "src/local/Kbuild.include": "obj-m += example.o\n",
    "src/local/example.c": "",
    "Kconfig": 'source "config/Kconfig"\n',
    "config/Kconfig": "# options\n",
  });
  const spec = scanRepository(dir);
  const { edges, nodes } = spec.environments.detected;
  assert.equal(edges.find((e) => e.file === "src/Makefile:1").source, "mk/Kbuild.include");
  assert.equal(edges.find((e) => e.file === "Kconfig:1").source, "config/Kconfig");
  assert.ok(nodes.some((n) => n.location === "config" && n.files.includes("Kconfig:1")));
  assert.ok(!edges.some((e) => e.file === "src/Makefile:2"));
  assert.deepEqual(spec.evidence.unresolvedBuildReferences.map((r) => r.file), ["src/Makefile:2"]);
});

test("multiline declarations, comments, checked pointers and free do not mask actual unsafe uses", (t) => {
  const spec = scanRepository(fixture(t, {
    "src/example.c": [
      "extern char *", "strcpy(char *, const char *);",
      "void f(char *s) {",
      "  char *p =", "    malloc(12);", "  p[0] = 0;",
      "  strcpy /* copy */ (p, s);",
      "  void *q = malloc(8);", "  free(q);",
      "  char *r = calloc(1, 10);", "  r = s;",
      "  char *b = calloc(1, 4);", "  return b[0];",
      "}",
    ].join("\n"),
  }));
  assert.deepEqual(spec.findings.map((f) => f.file), ["src/example.c:5", "src/example.c:7", "src/example.c:12"]);
});

test("unrelated templates and helper servers do not turn libraries into services", (t) => {
  for (const [path, text] of [
    ["template.yaml", "description: redis\n"],
    ["sam.yaml", "description: istio\n"],
    ["app-stack.json", '{"store":"postgres"}'],
  ]) {
    const spec = scanRepository(fixture(t, { [path]: text }));
    assert.equal(spec.project.kind, "unknown");
    assert.deepEqual(spec.environments.detected.nodes, []);
    assert.equal(spec.evidence.datastore, false);
  }
  const library = scanRepository(fixture(t, {
    "core.c": "int run(void) { return 1; }\n",
    "utils/validator/main.py": "import fastapi\n",
    "utils/validator/requirements.txt": "fastapi\n",
    "src/demo.js": "// http.createServer();\n/*\nhttp.createServer();\n*/",
  }));
  assert.equal(library.evidence.httpServer, false);
  assert.deepEqual(library.views, {});
  assert.deepEqual(library.findings, []);
  const tcp = scanRepository(fixture(t, { "src/lib.rs": 'let listener = TcpListener::bind("localhost:80");' }));
  assert.equal(tcp.evidence.httpServer, false);
  assert.deepEqual(tcp.views, {});
});

test("native modules do not take ownership of a service or supply layers from its name", (t) => {
  const base = {
    "services/auth/package.json": '{"name":"identity"}',
    "services/auth/index.js": "import express from 'express';",
    "services/auth/src/routes/user.ts": "export const user = {};",
    "utils/demo/http.js": "http.createServer();",
  };
  for (const files of [base, { ...base, "services/auth/src/helper.c": "", "services/auth/src/db/query.c": "" }]) {
    const spec = scanRepository(fixture(t, files));
    const view = spec.views["current-api"];
    assert.equal(spec.defaultNode, "pkg-identity");
    assert.equal(view.parentNodeId, "pkg-identity");
    assert.ok(view.nodes.some((n) => n.id === "api-router"));
    assert.ok(!view.nodes.some((n) => n.id === "auth-mw" || n.id === "domain-services"));
    if (files !== base) assert.deepEqual(view.nodes.find((n) => n.id === "data-repo").files, ["services/auth/src/db/query.c"]);
    assert.ok(spec.findings.every((f) => f.nodeIds.includes(spec.defaultNode)));
  }
  const bare = scanRepository(fixture(t, { "server.js": "http.createServer();", "db/x.js": "", "db/y.js": "" }));
  assert.ok(bare.views["current-api"].nodes.some((n) => n.id === "data-repo"));
});

test("strict layouts keep CI, build references, proxies and data labels separate", (t) => {
  const tmp = fixture(t, {});
  for (const files of [
    { "Kbuild": "obj-y += dir/\n", "main.c": "", "dir/a.c": "", "compose.yaml": "services:\n  redis:\n    image: redis\n" },
    { "Kbuild": "obj-y += src/\n", "src/a.c": "", "router/router.S": "", "nginx.conf": "server { listen 80; }\n" },
    { "services/a/Dockerfile": "FROM scratch\n", "services/b/Dockerfile": "FROM scratch\n" },
    { "apps/a/build.gradle": "", "apps/b/build.gradle": "" },
  ]) {
    const spec = scanRepository(fixture(t, { ...files, ".github/workflows/ci.yml": "jobs: {}\n" }));
    assert.ok(spec.project.repos.length >= 2);
    const file = join(tmp, "scan.json");
    writeFileSync(file, JSON.stringify(spec));
    run([validator, file, "--strict"]);
  }
});

test("strict validation rejects broken coverage, citations and partially supplied audits", (t) => {
  const spec = scanRepository(fixture(t, {
    "Kbuild": "obj-y += src/\n",
    "Makefile": "all:\n\t$(CC) -o app src/main.c\n",
    "src/main.c": "void f(char *to, char *from) { strcpy(to, from); }",
    "README.md": "# Notes\n",
  }));
  const file = join(fixture(t, {}), "scan.json");
  writeFileSync(file, JSON.stringify(spec));
  run([validator, file, "--strict"]);
  for (const [corrupt, pattern] of [
    [(s) => s.project.coverage.analyzed.push("src/main.c"), /paths must be distinct/],
    [(s) => { s.project.coverage.skipped[0].reason = ""; }, /needs a reason/],
    [(s) => { s.evidence.ci = true; }, /inconsistent scan evidence/],
    [(s) => { s.findings[0].file = "README.md:99"; }, /citation must match/],
    [(s) => { s.findings[0].evidence.file = "unread.c"; }, /citation must match/],
    [(s) => { s.environments.detected.edges[0].file = "missing/Makefile:3"; }, /invalid build edge evidence/],
    [(s) => { s.environments.detected.edges[0].definitions = ["Kbuild:1", "README.md:1"]; }, /invalid build edge evidence/],
    [(s) => { s.environments.detected.edges[0].definitions = []; }, /invalid build edge evidence/],
    [(s) => { s.environments.detected.nodes.find((n) => n.declarations.length).declarations[0].file = "Makefile:0"; }, /invalid build declaration/],
    [(s) => { s.multicloud = {}; }, /multicloud.providers/],
  ]) {
    const invalid = structuredClone(spec);
    corrupt(invalid);
    writeFileSync(file, JSON.stringify(invalid));
    const result = spawnSync(process.execPath, [validator, file, "--strict"], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stdout, pattern);
  }
});

test("reused sequential finding IDs cannot hide changes in the PR diff", (t) => {
  const root = fixture(t, { "main.c": "void f(char *a, char *b) { strcpy(a, b); }\n" });
  const base = scanRepository(root);
  writeFileSync(join(root, "main.c"), "void f(char *a, char *b) { gets(a); }\n");
  const head = scanRepository(root);
  assert.equal(base.findings[0].id, head.findings[0].id);
  const tmp = fixture(t, { "base.json": JSON.stringify(base), "head.json": JSON.stringify(head) });
  const out = join(tmp, "diff.md");
  run([action, "--base-spec", join(tmp, "base.json"), "--head-spec", join(tmp, "head.json"), "--post-comment", "false", "--out", out]);
  const md = readFileSync(out, "utf8");
  assert.match(md, /New findings:\*\* 1/);
  assert.match(md, /Resolved findings:\*\* 1/);
  assert.match(md, /strcpy/);
  assert.match(md, /gets/);
});

const sharedKvm = "KVM ?= ../../../virt/kvm\nkvm-y := $(KVM)/kvm_main.o\n";
const x86Kvm = "include $(srctree)/virt/kvm/Makefile.kvm\nobj-$(CONFIG_KVM_X86) += kvm.o\n";

test("Kbuild defaults in a directly included fragment resolve in the includer's directory with all receipts", t => {
  const root = fixture(t, {
    "arch/x86/Kbuild": "obj-$(CONFIG_KVM) += kvm/\n",
    "arch/x86/kvm/Makefile": x86Kvm,
    "virt/kvm/Makefile.kvm": sharedKvm,
    "virt/kvm/kvm_main.c": "",
  });
  const out = join(fixture(t, {}), "snapshot.json");
  run([cli, "scan", root, "--include-excerpts", "--out", out]);
  run([validator, out, "--strict"]);
  const { environments: { detected: { nodes, edges } } } = JSON.parse(readFileSync(out));
  const x86 = nodes.find(n => n.location === "arch/x86/kvm").id;
  const kvm = nodes.find(n => n.location === "virt/kvm").id;
  const object = edges.find(e => e.source === "virt/kvm/kvm_main.c");
  assert.deepEqual([object.from, object.to, object.file, object.target],
    [x86, kvm, "virt/kvm/Makefile.kvm:2", "$(KVM)/kvm_main.o"]);
  assert.deepEqual(object.definitions, ["arch/x86/kvm/Makefile:1", "virt/kvm/Makefile.kvm:1"]);
  assert.equal(object.buildResolution, "declared-default");
  const path = JSON.parse(run([cli, "path", "--spec", out, "--from", x86, "--to", kvm, "--json"]).stdout);
  const pathEdge = [path, ...path.alternatives].flatMap(r => r.edges).find(e => e.buildResolution === "declared-default");
  assert.deepEqual(pathEdge.definitions, object.definitions);
  assert.equal(pathEdge.source, object.source);
  assert.match(pathEdge.evidence.excerpt, /kvm_main\.o/);
});

test("static include defaults do not evaluate functions, overrides, conditions or out-of-tree paths", t => {
  for (const [fragment, main] of [
    [sharedKvm, x86Kvm + "KVM = ../../../alternate\n"],
    [sharedKvm + "KVM += alternate\n", x86Kvm],
    ["ifdef CONFIG_OTHER\n" + sharedKvm + "endif\n", x86Kvm],
    [sharedKvm.replace("../../../virt/kvm", "$(shell missing)"), x86Kvm],
    [sharedKvm.replace("../../../virt/kvm", "../../../../virt/kvm"), x86Kvm],
    [sharedKvm, "ifdef CONFIG_OTHER\n" + x86Kvm + "endif\n"],
    [sharedKvm, x86Kvm + "include $(DYNAMIC)\n"],
    [sharedKvm, x86Kvm.replace("Makefile.kvm", "Makefile.kvm $(DYNAMIC)")],
  ]) {
    const { environments, evidence } = scanRepository(fixture(t, {
      "arch/x86/kvm/Makefile": main, "virt/kvm/Makefile.kvm": fragment, "virt/kvm/kvm_main.c": "",
    }));
    assert.ok(!environments.detected.edges.some(e => e.source === "virt/kvm/kvm_main.c"));
    assert.ok(evidence.unresolvedBuildReferences.some(r => r.target === "$(KVM)/kvm_main.o"));
  }
});
