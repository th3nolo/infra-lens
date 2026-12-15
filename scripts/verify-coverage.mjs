#!/usr/bin/env node
// Acceptance checks for scans of native projects. Run from the repository root.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { exportMarkdown } from "../infra-lens/src/core.mjs";
import { scanRepository } from "../infra-lens/src/scanner.mjs";

function scanFixture(files) {
  const root = mkdtempSync(join(tmpdir(), "infra-lens-coverage-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      const full = join(root, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    const onDisk = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath ?? entry.path, entry.name)).replaceAll("\\", "/"))
      .sort();
    assert.deepEqual(onDisk, Object.keys(files).sort());
    return { spec: scanRepository(root, "c-fixture", "Org"), onDisk };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const deep = "a/b/c/d/e/f/g/h/i/deep.c";
const { spec, onDisk } = scanFixture({
  "Makefile": "all:\n\t$(CC) -o app src/main.c\n",
  "Kbuild": "obj-y += src/\nobj-y += src/net/\n",
  "src/main.c": '#include <stdio.h>\n#include <string.h>\nint main(int argc, char **argv) {\n  char buf[16];\n  strcpy(buf, argv[1]);\n  return 0;\n}\n',
  "src/net/server.c": '#include "server.h"\nint listen_on(int port) { return port; }\n',
  "src/net/server.h": "int listen_on(int port);\n",
  "src/core/parser.c": "int parse(const char *s) { return s ? 1 : 0; }\n",
  "include/core.h": "int parse(const char *s);\n",
  [deep]: "int deep(void) { return 1; }\n",
  "Documentation/requirements.txt": "sphinx==7.2.6\n",
  "tools/gen.py": 'print("gen")\n',
  "README.md": "# c-fixture\n",
});
const { coverage, stack, kindSignal } = spec.project;
const analyzed = new Set(coverage?.analyzed);
const { nodes, edges } = spec.environments[spec.defaultEnv];
const md = exportMarkdown(spec);
let count = 0;
let failed = 0;
function check(name, verify) {
  count++;
  try {
    verify();
    console.log(`PASS  ${count}. ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${count}. ${name}\n        ${err.message}`);
  }
}

check("scan reports coverage without caps", () => {
  assert.ok(Number.isInteger(coverage?.total));
  assert.ok(Array.isArray(coverage.analyzed) && Array.isArray(coverage.skipped));
  assert.deepEqual(coverage.capsApplied, []);
});
check("analyzed and skipped counts reconcile with the disk", () => {
  assert.equal(coverage.total, onDisk.length);
  assert.equal(coverage.analyzed.length + coverage.skipped.length, coverage.total);
});
check("every path is accounted for exactly once and skips have reasons", () => {
  assert.ok(coverage.skipped.every(({ reason }) => typeof reason === "string" && reason.trim()));
  assert.deepEqual([...coverage.analyzed, ...coverage.skipped.map((s) => s.path)].sort(), onDisk);
  assert.ok(analyzed.has("tools/gen.py"));
});
check("every C source and header is analyzed", () => {
  for (const path of onDisk.filter((p) => /\.(c|h)$/.test(p))) assert.ok(analyzed.has(path), path);
});
check("a source deeper than eight levels is analyzed", () => assert.ok(analyzed.has(deep), deep));
check("C is in the stack and tooling does not change it", () => {
  assert.equal(stack, "C");
  assert.equal(spec.project.languageStats.C, 6);
});
check("all five source directories are modules with real Kbuild references", () => {
  const byDir = new Map(nodes.map((n) => [n.location, n]));
  for (const dir of ["src", "src/net", "src/core", "include", dirname(deep)]) {
    assert.ok(byDir.has(dir), `missing module ${dir} (${nodes.length} nodes)`);
  }
  for (const [dir, line] of [["src", 1], ["src/net", 2]]) {
    const node = byDir.get(dir);
    const ref = `Kbuild:${line}`;
    assert.ok(node.files.includes(ref), ref);
    assert.ok(edges.some((edge) => edge.to === node.id && edge.file === ref), ref);
  }
});
check("classification cites product evidence", () => {
  assert.doesNotMatch(kindSignal, /Documentation|requirements|tools\/gen/);
  assert.match(kindSignal, /\.(c|h)\b|Makefile|Kbuild/);
});
check("the string copy is reported at the correct line", () => {
  assert.ok(spec.findings.some((f) => f.file === "src/main.c:5" && /strcpy/.test(f.title)));
});
check("no unsupported audit sections or service accounts", () => {
  assert.doesNotMatch(md, /Multi-Cloud Comparison|Service Account Separation|c-fixture-(app|deploy-ci)-sa/);
  for (const key of ["capacityModel", "costModel", "scaling", "multicloud", "iamAndNetwork", "compliance", "selfHosted"]) {
    assert.equal(spec[key] ?? null, null, key);
  }
  assert.equal(spec.evidence.deployManifest, false);
  assert.equal(spec.evidence.iac, false);
  assert.match(md, /Not assessed \(no evidence\)/);
});
check("no L3 request pipeline for a non-HTTP project", () => {
  assert.deepEqual(Object.keys(spec.views ?? {}), []);
  assert.deepEqual(Object.keys(spec.flowSteps ?? {}), []);
  assert.ok(nodes.every((node) => !node.childViewId));
  assert.doesNotMatch(md, /Service Internals|Request Lifecycle/);
});
check("all 600 C files and 61 YAML files are analyzed, including late evidence", () => {
  const files = {};
  for (let i = 0; i < 600; i++) files[`src/file-${i}.c`] = `int f${i}(void) { return ${i}; }\n`;
  files["src/file-599.c"] = "void copy(char *to, char *from) { strcpy(to, from); }\n";
  for (let i = 0; i < 60; i++) files[`config/${i}.yaml`] = "enabled: true\n";
  files["config/z.yaml"] = "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: fixture\n";
  const large = scanFixture(files);
  assert.deepEqual(large.spec.project.coverage.analyzed.slice().sort(), large.onDisk);
  assert.equal(large.spec.project.languageStats.C, 600);
  assert.ok(large.spec.findings.some((f) => f.file === "src/file-599.c:1"));
  assert.equal(large.spec.evidence.iac, true);
});

console.log(`\n${count - failed}/${count} invariants hold`);
process.exitCode = failed ? 1 : 0;
