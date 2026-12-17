import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dispatchTool } from "../src/engine.mjs";
import { scanRepository } from "../src/scanner.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const upstream = "polly/lib/External/isl";
const notice = "polly/lib/External/README.txt";
const cmake = "polly/lib/External/CMakeLists.txt";
const marker = 'if (POLLY_BUNDLED_ISL)\n  set(ISL_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/isl")';
const workspace = [
  "project(LLVM LANGUAGES C CXX)",
  'set(LLVM_ALL_PROJECTS "clang;polly")',
  'set(LLVM_EXTRA_PROJECTS "libc")',
  'set(LLVM_KNOWN_PROJECTS "${LLVM_ALL_PROJECTS};${LLVM_EXTRA_PROJECTS}")',
  'set(LLVM_EXTERNAL_${upper_proj}_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../${proj}" CACHE PATH "")',
].join("\n");
const sample = "void sample(char *out, const char *in, size_t n) { memcpy(out, in, n); }\n";

function fixture(t, overrides) {
  const root = mkdtempSync(join(tmpdir(), "infra-polly-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, value] of Object.entries({
    "LICENSE.TXT": "The LLVM Project is under the Apache License v2.0 with LLVM Exceptions:\n",
    "llvm/CMakeLists.txt": workspace,
    "polly/lib/owned.c": sample,
    "elsewhere/lib/External/isl/other.c": sample,
    [notice]: "The libraries in this directory are mirrored from external projects.\n\n# isl\nLicense: MIT-STYLE\nDetails: isl/LICENSE\n",
    [cmake]: marker,
    [upstream + "/LICENSE"]: "MIT License (MIT)\n",
    [upstream + "/isl.c"]: sample,
    ...overrides,
  })) {
    if (value === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value);
  }
  return root;
}

test("a proven Polly mirror is excluded from product findings but stays in opt-in vendor review", t => {
  const repo = fixture(t);
  const result = JSON.parse(execFileSync(process.execPath, [cli, "scan", repo, "--include-vendored", "--json"], {encoding: "utf8"}));
  const viaTool = dispatchTool({}, "infra_scan_repo", {repoPath: repo, includeVendored: true});
  for (const s of [result, viaTool]) {
    assert.deepEqual(s.findings.map(f => f.evidence.file).sort(), [
      "elsewhere/lib/External/isl/other.c", "polly/lib/owned.c",
    ]);
    assert.deepEqual(s.vendored.trees.map(v => [v.path, v.basis, v.markers]), [
      [upstream, "declared-upstream-mirror", [notice, cmake, upstream + "/LICENSE"]],
    ]);
    assert.deepEqual(s.vendored.findings.map(f => f.evidence.file), [upstream + "/isl.c"]);
  }
  const defaultScan = scanRepository(repo);
  assert.equal(defaultScan.vendored.trees.length, 1);
  assert.equal(defaultScan.vendored.findings.length, 0);
});

test("directory names and partial Polly mirror signals leave existing attribution unchanged", t => {
  for (const override of [
    {"llvm/CMakeLists.txt": null},
    {[notice]: null},
    {[cmake]: marker.replace("/isl", "/other")},
    {[cmake]: "#[=[\n" + marker + "\n]=]"},
    {[cmake]: 'message("not a declaration\n' + marker + '\n")'},
    {[upstream + "/LICENSE"]: "unrelated license"},
  ]) {
    const s = scanRepository(fixture(t, override));
    assert.ok(s.findings.some(f => f.evidence.file === upstream + "/isl.c"));
    assert.equal(s.vendored.trees.length, 0);
  }
});
