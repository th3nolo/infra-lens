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
  assert.equal(spec.project.languageStats.Python, 1);
  assert.ok(spec.project.repos.some((r) => r.location === "utils/validator"));
  assert.equal(spec.project.repos[0].location, "src");
  assert.equal(spec.evidence.httpServer, false);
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
