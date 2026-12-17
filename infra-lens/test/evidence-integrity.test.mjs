import { spawnSync } from "node:child_process";
import { sourceOptions, validateEvidence } from "../src/evidence-integrity.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { scanRepository } from "../src/scanner.mjs";

function fixture(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "infra-lens-p0-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  return dir;
}

const endpoint = { "Dockerfile": "FROM scratch\n", ".github/workflows/test.yml": "on: push\njobs:\n  unit:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hello\n" };
const issues = (spec, ...args) => validateEvidence(spec, sourceOptions(args)).errors.join("\n");
const validator = ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs";

test("source proof is independent of structural checks, including the two-field mutation", t => {
  const dir = fixture(t, endpoint);
  const spec = scanRepository(dir, "case", "example", { includeExcerpts: true });
  assert.equal(validateEvidence(spec).status, "unverified");
  const target = fixture(t, { "scan.json": JSON.stringify(spec) });
  assert.equal(issues(spec, "--source", dir), "");
  assert.equal(issues(spec, "--inventory", join(target, "scan.json")), "");
  const f = spec.findings.find(f => f.rule.id === "docker-ci");
  f.file = f.evidence.file + ":999999";
  f.evidence.line = 999999;
  assert.match(issues(spec), /outside saved source bounds/);
  assert.match(issues(spec, "--source", dir), /line outside source bounds/);
  const invalid = join(target, "invalid.json");
  writeFileSync(invalid, JSON.stringify(spec));
  const result = spawnSync(process.execPath, [validator, invalid, "--strict"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /outside saved source bounds/);
});

test("the CLI reports structural validity separately from failed independent proof", t => {
  const one = fixture(t, endpoint), empty = fixture(t, {});
  const file = join(empty, "scan.json");
  writeFileSync(file, JSON.stringify(scanRepository(one, "example")));
  const run = (...args) => spawnSync(process.execPath, [validator, file, "--strict", ...args], { encoding: "utf8" });
  const portable = run();
  assert.equal(portable.status, 0);
  assert.match(portable.stdout, /Structure:\s+valid/);
  assert.match(portable.stdout, /Evidence:\s+unverified/);
  const missing = run("--verify-source", "--source", empty);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /Structure:\s+valid/);
  assert.match(missing.stdout, /Evidence:\s+invalid/);
  assert.equal(run("--source", one).status, 0);
});

test("authored citations are scoped by repository, revision and location", t => {
  const a = fixture(t, { "src/main.py": "one\ntwo\nthree\n" });
  const b = fixture(t, { "src/main.py": "one\ntwo\n" });
  const options = ["--source", "a=" + a, "--source", "b=" + b, "--revision", "b=rev-1"];
  const spec = { findings: [{ id: "A", repo: "a", file: "src/main.py:2-3" },
    { id: "B", repo: "b", file: "src/main.py:1-2", revision: "rev-1" }] };
  assert.equal(issues(spec, ...options), "");
  assert.match(issues(spec, "--verify-source"), /requires --source/);
  const f = spec.findings[1];
  f.id = "A";
  assert.match(issues(spec), /Duplicate finding ID A in findings\[0\] and findings\[1\]/);
  f.id = "B";
  f.revision = "rev-2";
  assert.match(issues(spec, ...options), /different source revision/);
  f.revision = "rev-1";
  f.file = "src/main.py:2-3";
  assert.match(issues(spec, ...options), /outside source bounds/);
  f.file = "missing.py:1";
  assert.match(issues(spec, ...options), /missing or unsafe/);
  for (const file of ["../file:1", "C:\\dev\\config:1", "/etc/config:1", "src/a:2-1", "data:0", "file:1-0", "file:1.5", ".git/config:2", "AUX:1"]) {
    f.file = file;
    assert.match(issues(spec), /invalid citation|unsafe path/);
  }
});

test("a final line terminator belongs to the cited source, including CRLF", t => {
  for (const ending of ["", "\n", "\r\n"]) {
    const source = "void f() { memcpy(a, b, n); }" + ending;
    const root = fixture(t, { "io.c": source });
    const scan = scanRepository(root, "case", "example", { includeExcerpts: true });
    const f = scan.findings.find(f => f.evidence.file === "io.c");
    assert.equal(f.excerpt, source);
    assert.equal(scan.scanMeta.inventory["io.c"].lines, 1);
    assert.equal(issues(scan, "--source", root), "");
    const trusted = fixture(t, { "scan.json": JSON.stringify(scan) });
    assert.equal(issues(scan, "--inventory", join(trusted, "scan.json")), "");

    // Check excerpt validation independently of the snapshot identity check.
    const item = { id: "one", file: "io.c:1", excerptStartLine: 1 };
    const verify = excerpt => issues({ findings: [{ ...item, excerpt }] }, "--source", root);
    assert.equal(verify(source), "");
    assert.match(verify(source + "\n"), /excerpt/);
    assert.match(verify(source.replace("memcpy", "other")), /excerpt/);
    assert.match(verify(source + "extra"), /excerpt/);
    item.file = "io.c:2";
    assert.match(verify(source), /outside source bounds/);
  }
});

test("wrong bytes, changed excerpts, mismatched locations and absence anchors fail separately", t => {
  const root = fixture(t, endpoint);
  const source = scanRepository(root, "case", "example", { kind: "service", includeExcerpts: true });
  assert.equal(issues(source, "--source", root), "");
  const f = source.findings.find(f => f.evidence.kind === "present");
  const original = f.excerpt;
  f.excerpt = "incorrect";
  assert.match(issues(source, "--source", root), /excerpt/);
  f.excerpt = original;
  writeFileSync(join(root, f.evidence.file), original + "\n# edited");
  assert.match(issues(source, "--source", root), /digest mismatch/);
  const absent = source.findings.find(f => f.evidence.kind === "absent");
  absent.evidence.line = 4;
  assert.match(issues(source), /citation must match/);
  delete absent.evidence.line;
  absent.evidence.scope.globs = [];
  assert.match(issues(source), /absence search scope/);
});

test("supporting locations, source revisions and independent inventories have their own proof", t => {
  const dir = fixture(t, {
    ...endpoint, "server.js": "import express from 'express'\nconst app = express()\napp.get('/home', show)\napp.listen(8080)\n",
    ".github/workflows/build.yml": "on: push\njobs:\n  build:\n    steps:\n      - run: docker build .\n",
  });
  const spec = scanRepository(dir, "api");
  assert.equal(issues(spec, "--source", dir), "");
  assert.ok(validateEvidence(spec, sourceOptions(["--source", dir])).supporting > 0);
  const copy = structuredClone(spec);
  copy.evidence.imageCoverage.artifacts[0].builds[0].line = 99999;
  assert.match(issues(copy, "--source", dir), /outside source bounds/);
  assert.match(issues(copy), /original snapshot/);
  const modified = structuredClone(spec);
  modified.scanMeta.commitSha = "a".repeat(40);
  assert.match(issues(modified, "--source", dir, "--revision", "b".repeat(40)), /different source revision/);
  const path = join(dir, "spec.json");
  writeFileSync(path, JSON.stringify(spec));
  assert.throws(() => sourceOptions(["--inventory", path], path), /independent/);
});

test("new matches cannot reassign stable references to old observations", t => {
  const root = fixture(t, { "z.c": "void f() { memcpy(a, b, n); }" });
  const a = scanRepository(root), repeat = scanRepository(root);
  assert.equal(a.scanMeta.snapshotId, repeat.scanMeta.snapshotId);
  assert.match(a.scanMeta.toolBuild, /^[a-f0-9]{64}$/);
  writeFileSync(join(root, "a.c"), "void g() { memcpy(a, b, n); }");
  const b = scanRepository(root);
  assert.notEqual(a.scanMeta.snapshotId, b.scanMeta.snapshotId);
  assert.equal(a.findings[0].origin.ref, b.findings.find(f => f.evidence.file === "z.c").origin.ref);
  assert.notEqual(a.findings[0].origin.ref, b.findings.find(f => f.evidence.file === "a.c").origin.ref);
  const duplicate = structuredClone(b);
  duplicate.findings[1].id = duplicate.findings[0].id;
  assert.match(issues(duplicate), /Duplicate finding ID/);
});

test("source verification covers auxiliary listeners, controls, and embedded storage", t => {
  const root = fixture(t, {
    "go.mod": "module demo\n",
    "main.go": 'import ("net/http"; "golang.org/x/time/rate"; "go.etcd.io/bbolt")\nfunc run(){\n' +
      'bbolt.Open(path, mode, opts)\nrate.NewLimiter(2, 1)\nhttp.MaxBytesReader(w, r.Body, size)\n' +
      'http.ListenAndServe(":6060", nil)\n}',
  });
  const spec = scanRepository(root, "demo");
  const options = ["--verify-source", "--source", root];
  assert.equal(issues(spec, ...options), "");
  for (const group of ["goListeners", "requestBounds", "goLimiters", "embeddedStores"]) {
    const changed = structuredClone(spec);
    changed.evidence[group][0].line = 1000;
    assert.match(issues(changed, ...options), /1000/);
  }
});
