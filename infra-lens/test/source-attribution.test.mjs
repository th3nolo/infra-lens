import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { scanRepository } from "../src/scanner.mjs";
import { beginRevision, scanMetadata } from "../src/scan-provenance.mjs";
import { whyFinding } from "../src/why-finding.mjs";
import { sourceOptions, validateEvidence } from "../src/evidence-integrity.mjs";
import { dispatchTool } from "../src/engine.mjs";
import { exportMarkdown, searchSpec, formatScanChangesMarkdown, generateTickets } from "../src/core.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const validate = fileURLToPath(new URL("../../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs", import.meta.url));
function tree(t, data) {
  const dir = mkdtempSync(join(tmpdir(), "attribution-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "sample");
  for (const [p, content] of Object.entries(data)) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), content);
  }
  const check = (spec) => {
    const path = join(dir, "report.json");
    writeFileSync(path, JSON.stringify(spec));
    execFileSync(process.execPath, [validate, path, "--strict"], { stdio: "pipe" });
  };
  return { repo, check };
}
const native = "void sample(char *out, const char *in, size_t n) { memcpy(out, in, n); }\n";
const inline = {
  "go.mod": "module example.com/hello\n",
  "pkg/service/main.go": "package service\n",
  "pkg/service/other/CMakeLists.txt": "project(helper)\n",
  "pkg/service/other/COPYING": "fixture\n",
  "pkg/service/other/src/dep.c": native,
  "pkg/service/other/Makefile": "all: dep.o\n",
  "pkg/service/other/helper.go": "package library\n",
  "pkg/service/other/extra/package.json": '{"dependencies":{"express":"*"}}',
  "pkg/service/other/extra/service.js": "require('express')",
  "pkg/service/other/extra/compose.yaml": "redis",
  "pkg/service/extra/extra.c": native,
  "pkg/service/extra/CMakeLists.txt": "project(main)\n",
};
test("a service absence names the actual code signal and keeps absence separate from a hit", t => {
  for (const [path,code] of [
    ["src/main.ts", "// import express from 'express'\nimport express from 'express';"],
    ["app/services/x.rb", "# require 'sinatra'\nrequire 'sinatra'"],
    ["app/server.py", "# from fastapi import FastAPI\nfrom fastapi import FastAPI"],
  ]) {
    const {repo,check} = tree(t, {"package.json": '{"name":"demo","dependencies":{"express":"*"}}', [path]: code});
    const spec = scanRepository(repo, null, null, {includeExcerpts:true});
    assert.ok(spec.findings.length);
    for (const f of spec.findings.filter(f => f.evidence.kind === "absent")) {
      assert.equal(f.file, path + ":2");
      assert.equal(f.evidence.file, path);
      assert.deepEqual(f.evidence.trigger, {file:path, line:2, kind:"service"});
      assert.equal(f.evidence.line, undefined);
      assert.equal(f.excerpt, undefined);
      const w = whyFinding(spec, f.id);
      assert.equal(w.location, path + ":2");
      assert.deepEqual(w.evidence.trigger, f.evidence.trigger);
      assert.equal(w.excerpt, null);
    }
    check(spec);
  }
});
test("an absence with no source trigger remains project-scoped", t => {
  const {repo,check} = tree(t, {"package.json": '{"name":"demo","dependencies":{"express":"4"}}',
    "src/other.js": "export const answer = 42;", "test/fake.js":"require('express')"});
  const s = scanRepository(repo);
  assert.ok(s.findings.length);
  for (const f of s.findings) {
    assert.equal(f.file,null);
    assert.equal(f.evidence.file,null);
    assert.equal(f.evidence.attribution, "project");
    assert.equal(f.evidence.trigger, undefined);
    assert.equal(whyFinding(s,f.id).location, null);
  }
  const matches=searchSpec(s,s.findings[0].title).hits.filter(r=>r.kind==="finding");
  assert.ok(matches[0].detail.startsWith("Project scope"));
  for (const text of [exportMarkdown(s), JSON.stringify(generateTickets(s)),
    formatScanChangesMarkdown({summary:{hasChanges:true},newFindings:s.findings})]) {
    assert.match(text,/Project scope/);
    assert.doesNotMatch(text,/`null`/);
  }
  check(s);
});

test("a manifest with a source extension cannot become a service trigger", t => {
  const {repo,check}=tree(t,{
    "setup.py":"from fastapi import FastAPI\n",
    "requirements.txt":"fastapi\n",
    "compose.yaml":"services: {}",
    "package.json":'{"name":"test"}',
  });
  const s=scanRepository(repo);
  assert.ok(s.findings.length && s.findings.every(f=>f.file===null));
  check(s);
  const f=s.findings[0];
  f.file="package.json:1";
  Object.assign(f.evidence,{attribution:"service",file:"package.json",trigger:{kind:"service",file:"package.json",line:1}});
  assert.throws(()=>check(s));
});

test("examples inside strings and documentation cannot provide a service citation", t => {
  const samples = {
    "message.js": "const example = `require('express')`;",
    "fragment.go": "package fragment\nconst example = `http.ListenAndServe()`",
    "dialog.py": '"""\nfrom fastapi import FastAPI\n"""',
    "comment.rb": "=begin\nrequire 'sinatra'\n=end",
  };
  const {repo,check} = tree(t, { ...samples, "package.json":'{"name":"app","dependencies":{"express":"4"}}' });
  const s = scanRepository(repo);
  assert.deepEqual(s.evidence.files.httpServer, ["package.json"]);
  assert.ok(s.findings.length && s.findings.every(f=>f.file===null));
  check(s);
});

test("service citations follow the package owning a source trigger instead of the largest workspace", t => {
  const {repo,check}=tree(t,{
    "package.json":'{"name":"workspace","private":true,"workspaces":["packages/*"]}',
    "packages/big/package.json":'{"name":"big"}',
    "packages/big/one.js":"export const x = 42;",
    "packages/big/two.js":"export const y = 43;",
    "packages/small/package.json":'{"name":"small"}',
    "packages/small/service.js":"import app from 'express';",
  });
  const s=scanRepository(repo);
  const node=s.environments.detected.nodes.find(n=>n.location==="packages/small");
  assert.ok(node && s.findings.length);
  for (const f of s.findings) {
    assert.deepEqual(f.nodeIds,[node.id]);
    assert.equal(f.file,"packages/small/service.js:1");
  }
  check(s);
});

test("a Rust TCP service and a Go framework serving call have real, line-specific citations", t => {
  for (const [path, code, manifest] of [
    ["src/main.rs", "// start service\nfn serve() { let s = TcpListener::bind(addr); }", {"Cargo.toml":'[package]\nname="sample"'}],
    ["cmd/api/main.go", "package main\nimport `github.com/gin-gonic/gin`; func main() { gin.Default().Run(addr) }", {"go.mod":"module example.test/m"}],
  ]) {
    const {repo,check}=tree(t,{...manifest,[path]:code});
    const spec=scanRepository(repo);
    assert.ok(spec.findings.length);
    for (const f of spec.findings) assert.equal(f.file,path+":2");
    check(spec);
  }
});

test("application declarations anchor service checks when deployment metadata was the only signal", t => {
  const signals = {
    "src/main.rs":"HttpServer::new(build_app);",
    "internal/web/app.go":'import "net/http"; func run() { http.Serve(listener, mux) }',
    "web/asgi.py":"application = get_asgi_application()",
    "bootstrap/app.php":"$app = new \\Demo\\App\\Application();",
  };
  for (const [path,source] of Object.entries(signals)) {
    const lead = path.endsWith(".go") ? "package web\n" : "\n";
    const {repo,check}=tree(t,{"compose.yaml":"services: {}",[path]:lead+source});
    const s=scanRepository(repo);
    assert.ok(s.findings.length);
    for (const f of s.findings) {
      assert.equal(f.file,path+":2");
      assert.deepEqual(f.evidence.trigger,{kind:"service",file:path,line:2});
    }
    check(s);
  }
  for (const [path,source] of [
    ["cli/main.php","$app = new \\Console\\Application();"],
    ["internal/app.go", 'package web\nimport _ `github.com/gin-gonic/gin`'],
    ["internal/app.go", "package web\nfunc StartWebServer() []*http.Server { return nil }"],
    ["internal/web.go","package web\nfunc StartWebServer() string { return \"offline\" }"],
    ["lib.py",'# application = get_wsgi_application()'],
    ["src/demo.rs",'// HttpServer::new(build_app)'],
  ]) {
    const s=scanRepository(tree(t,{[path]:source}).repo);
    assert.equal(s.evidence.httpServer,false);
  }
});
test("inline upstream trees are attached to one Go package without product dependencies or findings", t => {
  const {repo,check} = tree(t, inline);
  const s=scanRepository(repo);
  assert.deepEqual(s.findings.map(f=>f.evidence.file),["pkg/service/extra/extra.c"]);
  assert.equal(s.evidence.httpServer,false);
  assert.equal(s.evidence.datastore,false);
  assert.equal(s.project.languageStats.Go,1);
  assert.equal(s.project.languageStats.C,1);
  assert.equal(s.project.repos.some(p=>p.location.includes("/other")),false);
  const [copy]=s.vendored.trees;
  assert.equal(copy.path,"pkg/service/other");
  assert.equal(copy.owner,"pkg/service");
  assert.deepEqual(copy.nativeFiles,["pkg/service/other/src/dep.c"]);
  assert.deepEqual(s.project.repos.find(p=>p.location==="pkg/service").go.vendored,[copy.path]);
  assert.equal(s.vendored.enabled,false);
  assert.deepEqual(s.vendored.findings,[]);
  assert.ok(s.project.coverage.skipped.some(x=>x.path.endsWith("dep.c") && x.reason==="vendored"));
  check(s);
});
test("named vendor directories, opt-in and clean segregation through CLI and MCP", t => {
  const {repo,check} = tree(t, {"src/demo.c":native,"third_party/extra/copy.h":native,
    "vendor/dep/external.c":native,"third-party/lib/other.c":native,
    "third_party/extra/entry.go":"package main\n", "node_modules/vendor/never.c":native});
  const base=scanRepository(repo);
  assert.deepEqual(base.findings.map(x=>x.file),["src/demo.c:1"]);
  assert.equal(base.vendored.trees.length,3);
  assert.deepEqual(base.vendored.findings,[]);
  const opts = {repoPath:repo,includeVendored:true};
  const mcp = dispatchTool({}, "infra_scan_repo", opts);
  const parsed=JSON.parse(execFileSync(process.execPath, [cli,"scan","--include-vendored",repo,"--json"], {encoding:"utf8"}));
  for (const s of [mcp,parsed]) {
    assert.equal(s.vendored.enabled,true);
    assert.equal(s.scanMeta.config.includeVendored,true);
    assert.deepEqual(s.findings,base.findings);
    assert.deepEqual(s.project.languageStats,base.project.languageStats);
    assert.deepEqual(s.checklist,base.checklist);
    assert.equal(s.vendored.findings.length,3);
    assert.ok(s.vendored.findings.every(f=>f.vendored && f.id.startsWith("V") && !f.excerpt));
    assert.deepEqual(s.vendored.findings.map(f=>f.file).sort(),["third-party/lib/other.c:1","third_party/extra/copy.h:1","vendor/dep/external.c:1"]);
    check(s);
    for (const entry of s.vendored.findings) {
      const detail = whyFinding(s, entry.id);
      assert.equal(detail.vendored, true);
      assert.equal(detail.tree, entry.tree);
      assert.equal(detail.evidence.file, entry.evidence.file);
      assert.equal(detail.excerpt, null);
      assert.equal(detail.rule.threshold, entry.rule.threshold);
    }
  }
  assert.throws(() => whyFinding(base, "V1"), /not found/);
  assert.equal(dispatchTool({}, "infra_scan_repo", {...opts,includeVendored:"false"}).vendored.enabled,false);
});

test("an opt-in vendored-only rule can be explained without changing product findings", t => {
  const {repo,check}=tree(t,{"app.js":"const answer=42;", "third_party/dep/example.c":native});
  const s=scanRepository(repo,null,null,{includeVendored:true,includeExcerpts:true});
  assert.deepEqual(s.findings,[]);
  assert.equal(s.vendored.findings.length,1);
  const why=whyFinding(s,"V1");
  assert.equal(why.excerpt,null);
  assert.ok(why.severity.rule && why.rule.threshold);
  assert.equal(why.vendored,true);
  check(s);
});

test("strict validation rejects inconsistent Go evidence and cross-scope vendor references", t => {
  const {repo,check}=tree(t,{...inline,
    "main.go":'package main\nimport "example.com/hello/pkg/service"\n',
  });
  const spec=scanRepository(repo, null, null, {includeVendored:true});
  check(spec);
  function rejected(change, pattern) {
    const edited=structuredClone(spec);
    change(edited);
    assert.throws(() => check(edited), err => pattern.test(String(err.stdout)+String(err.stderr)));
  }
  rejected(s => s.evidence.go.packageCount++, /Go package/);
  rejected(s => s.evidence.go.imports[0].sites[0].file="pkg/service/main.go", /Go import/);
  rejected(s => s.evidence.go.imports[0].target="example.com/other", /Go import/);
  rejected(s => s.project.repos.find(r=>r.go).go.evidence.line=0, /Go package/);
  rejected(s => s.vendored.trees[0].owner="pkg/not-here", /vendored/i);
  rejected(s => s.vendored.enabled=false, /vendored/i);
  rejected(s => s.vendored.findings[0].evidence.file="pkg/service/extra/extra.c", /vendored/i);
  rejected(s => s.findings.push({...s.vendored.findings[0],id:"S2",vendored:false}), /vendored/i);
});

test("project absence and guard citations cannot be fabricated or moved between files", t => {
  const {repo,check}=tree(t,{"app.js":'import express from "express";',
    "other.c":"void sample(char *out, char *in, size_t n) {\n if (n > 8) return;\n memcpy(out, in, n);\n}"});
  const s=scanRepository(repo);
  check(s);
  const absence=s.findings.find(f=>f.evidence.kind==="absent");
  const present=s.findings.find(f=>f.evidence.kind==="present");
  assert.ok(absence.evidence.trigger);
  assert.ok(present.evidence.guard);
  absence.evidence.trigger.file="other.c";
  assert.throws(()=>check(s));
  absence.evidence.trigger.file="app.js";
  present.evidence.guard.line=present.evidence.line+1;
  assert.throws(()=>check(s));
  delete present.evidence.guard;
  present.file=present.evidence.file=null;
  present.evidence.attribution="project";
  assert.throws(()=>check(s));
});
test("the project root and a lone build file are not an embedded dependency", t => {
  const {repo}=tree(t, {"CMakeLists.txt":"", "COPYING":"", "src/main.c":native, "lib/CMakeLists.txt":"", "lib/inhouse.c":native});
  symlinkSync(join(repo,"COPYING"),join(repo,"lib/COPYING"));
  const s=scanRepository(repo);
  assert.equal(s.findings.length,2);
  assert.equal(s.vendored.trees.length,0);
});
test("why reports a same-file candidate guard without copying source or trusting arbitrary guard data", t => {
  const {repo}=tree(t, {"src/demo.c":"void sample(char *out, char *in, size_t n) {\n if (n > 8) return;\n memcpy(out, in, n);\n}"});
  const s=scanRepository(repo);
  const f=s.findings[0];
  const why=whyFinding(s,f.id);
  assert.deepEqual(why.evidence.guard,{file:"src/demo.c",line:2,column:2,status:"unverified"});
  assert.ok(!JSON.stringify(why).includes("if (n > 8)"));
  f.evidence.guard.file="elsewhere.c";
  assert.equal(whyFinding(s,f.id).evidence.guard,undefined);
});

test("only a CI-linked Go helper with a real image build makes the CI claim inconclusive", t => {
  const reference = "jobs:\n  check:\n    steps:\n      - run: go run ./build/ci.go test\n";
  const command = 'package main\nimport "os/exec"\nfunc images(){ exec.Command("docker", "buildx", "build", ".") }';
  const common = {
    "go.mod":"module example.com/helper\n", "Dockerfile":"FROM scratch",
    ".github/workflows/ci.yml": reference,
    "tools/vendor/other/.github/workflows/ci.yml":"jobs:\n  build:\n    run: docker build .\n",
    "cmd/server/main.go":"package main\n",
  };
  const fixture = tree(t, {...common, "build/ci.go":command});
  const s=scanRepository(fixture.repo);
  assert.equal(s.findings.some(x=>x.rule.id==="docker-ci"),false);
  assert.deepEqual(s.evidence.ciImageBuild, { status:"indirect-unverified",
    workflow:{file:".github/workflows/ci.yml",line:4}, command:{file:"build/ci.go",line:3} });
  assert.ok(s.project.appliedRules.skipped.some(x=>x.rule==="docker-ci"));
  fixture.check(s);
  for (const extra of [
    {"build/unrelated.go":command}, {"build/ci.go":command.replace("exec.Command","// exec.Command")},
    {"build/ci.go":command.replace("buildx","inspect")}, {"build/ci.go":command.replace("docker","other")},
    {"build/ci.go":command, ".github/workflows/ci.yml":"jobs:\n  check:\n    # go run build/ci.go"},
  ]) {
    const other=scanRepository(tree(t,{...common,...extra}).repo);
    assert.ok(other.findings.some(f=>f.rule.id==="docker-ci"));
    assert.equal(other.evidence.ciImageBuild,undefined);
  }
});

test("Go build packages and test-prefixed production sources belong to the graph", t => {
  const {repo,check}=tree(t,{
    "go.mod":"module example.com/m\n",
    "internal/build/file.go":"package build\n",
    "internal/cmdtest/test_cmd.go":"package cmdtest\n",
    "cmd/cli/main.go":'package main\nimport (\n"example.com/m/internal/build"\n"example.com/m/internal/cmdtest"\n)\n',
    "tests/fake/main.go":"package main\n",
    "internal/testonly/x_test.go":"package testonly\n",
  });
  const s=scanRepository(repo);
  assert.equal(s.evidence.go.packageCount,3);
  assert.equal(s.evidence.go.importCount,2);
  check(s);
});

test("different listeners retain their own line, subject and independent source proof", t => {
  const listener = (port) => "import express from 'express'\nconst app = express()\napp.listen(" + port + ")\n";
  const { repo, check } = tree(t, {
    "package.json": '{"name":"two-entries"}',
    "src/api.js": listener(8001),
    "src/admin.js": "// separate listener\n" + listener(8002),
  });
  const spec = scanRepository(repo);
  const scoped = spec.findings.filter(f => f.subject?.entry);
  const expected = new Map([["src/api.js", 1], ["src/admin.js", 2]]);
  assert.equal(scoped.length, 4);
  assert.equal(new Set(scoped.map(f => f.origin.ref)).size, scoped.length);
  for (const f of scoped) {
    const path = f.subject.entry, line = expected.get(path);
    assert.ok(line);
    assert.equal(f.evidence.scope.entry, path);
    assert.equal(f.evidence.file, path);
    assert.deepEqual(f.evidence.trigger, {kind:"service", file:path, line});
    assert.equal(whyFinding(spec, f.id).location, path + ":" + line);
  }
  check(spec);
  const verified = validateEvidence(spec, sourceOptions(["--source", repo]));
  assert.deepEqual(verified.errors, []);
  assert.equal(verified.verified, spec.findings.length);
  const f = scoped[0];
  f.file = f.evidence.file + ":3";
  f.evidence.trigger.line = 3;
  assert.ok(validateEvidence(spec).errors.some(e => e.includes("observation reference mismatch")));
});

test("a project search stays unverified without a source citation and rejects an invented location", t => {
  const { repo } = tree(t, { "package.json": '{"name":"web","dependencies":{"express":"4"}}' });
  const spec = scanRepository(repo);
  assert.ok(spec.findings.length);
  const result = validateEvidence(spec, sourceOptions(["--source", repo]));
  assert.equal(result.status, "unverified");
  assert.equal(result.unverified, spec.findings.length);
  assert.equal(result.verified, 0);
  assert.deepEqual(result.errors, []);
  const f = spec.findings[0];
  f.file = "package.json:1";
  assert.ok(validateEvidence(spec).errors.some(e => e.includes("project scope")));
});

test("Go roles and import edges are checked against independent source bytes", t => {
  const { repo, check } = tree(t, {
    "go.mod": "module example.org/demo\n",
    "cmd/app/main.go": 'package main\nimport _ "example.org/demo/lib"\nfunc main(){}\n',
    "lib/data.go": "package lib\n",
  });
  const spec = scanRepository(repo);
  const options = sourceOptions(["--source", repo]);
  assert.equal(spec.evidence.go.imports.length, 1);
  assert.deepEqual(validateEvidence(spec, options).errors, []);
  assert.ok(validateEvidence(spec, options).supporting >= 3);
  check(spec);
  writeFileSync(join(repo,"lib/data.go"), "package changed\n");
  assert.ok(validateEvidence(spec, options).errors.some(e => e.includes("source digest mismatch")));
  spec.evidence.go.imports[0].sites[0].line = 9999;
  assert.ok(validateEvidence(spec, options).errors.some(e => e.includes("outside source bounds")));
});

test("a Go helper cannot certify other image targets or hide unresolved siblings", t => {
  const common = {
    "go.mod": "module example.org/demo\n",
    "build/ci.go": 'package main\nimport "os/exec"\nfunc build(){ exec.Command("docker", "build", ".") }\n',
    ".github/workflows/release.yml": "on: push\njobs:\n  release:\n    steps:\n      - run: go run ./build/ci.go test\n",
    "other/Dockerfile": "FROM scratch\n",
  };
  for (const extra of [{}, {"Dockerfile":"FROM scratch\n"}]) {
    const {repo, check} = tree(t,{...common, ...extra});
    const spec = scanRepository(repo);
    const f = spec.findings.find(x => x.rule.id === "docker-ci");
    assert.ok(f.subject.artifacts.includes("other/Dockerfile"));
    assert.ok(spec.evidence.imageCoverage.artifacts.every(a => a.status !== "configured"));
    assert.equal(spec.evidence.ciImageBuild, undefined);
    check(spec);
  }
});

const workspaceGrant = "====\nThe LLVM Project is under the Apache License v2.0 with LLVM Exceptions:\n====\n";
const workspaceCMake = [
  "project(LLVM LANGUAGES C CXX)",
  'set(LLVM_ALL_PROJECTS "clang;mlir;third-party;unmatched")',
  'set(LLVM_EXTRA_PROJECTS "libc" "flang")',
  'set(LLVM_KNOWN_PROJECTS "${LLVM_ALL_PROJECTS};${LLVM_EXTRA_PROJECTS}")',
  'set(LLVM_EXTERNAL_${upper_proj}_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../${proj}" CACHE PATH "")',
].join("\n");
function workspaceFixture(cmake = workspaceCMake) {
  const files = {"LICENSE.TXT": workspaceGrant, "llvm/CMakeLists.txt": cmake};
  for (const path of ["llvm", "clang", "mlir", "flang", "other", "third-party", "unmatched", "clang/embedded"]) {
    files[path + "/LICENSE.TXT"] = path === "unmatched" ? "Another upstream's license" : workspaceGrant + path;
    files[path + "/source.c"] = native;
    if (path !== "llvm") files[path + "/CMakeLists.txt"] = "project(Component)";
  }
  return files;
}

test("LLVM's declared sibling projects stay in product coverage; explicit and unverified vendors do not", t => {
  const {repo, check} = tree(t, workspaceFixture());
  const opts = { repoPath: repo, includeVendored: true };
  const fromCli = JSON.parse(execFileSync(process.execPath, [cli, "scan", "--include-vendored", repo, "--json"], {encoding: "utf8"}));
  const fromMcp = dispatchTool({}, "infra_scan_repo", opts);
  for (const result of [fromCli, fromMcp]) {
    const files = s => s.map(f => f.evidence.file).sort();
    assert.deepEqual(files(result.findings), ["clang/source.c", "flang/source.c", "llvm/source.c", "mlir/source.c"]);
    assert.deepEqual(result.vendored.trees.map(tree => tree.path), ["clang/embedded", "other", "third-party", "unmatched"]);
    assert.deepEqual(files(result.vendored.findings), ["clang/embedded/source.c", "other/source.c", "third-party/source.c", "unmatched/source.c"]);
    check(result);
  }
});

test("same license or a commented/duplicated sibling declaration does not unquarantine dependencies", t => {
  for (const cmake of [
    workspaceCMake.replace(/set\(LLVM_KNOWN_PROJECTS.*\)/, ""),
    workspaceCMake.replace("set(LLVM_ALL_PROJECTS", "# set(LLVM_ALL_PROJECTS"),
    workspaceCMake + '\nset(LLVM_ALL_PROJECTS "other")',
    "#[=[\n" + workspaceCMake + "\n]=]",
  ]) {
    const {repo} = tree(t, workspaceFixture(cmake));
    const result = scanRepository(repo);
    assert.equal(result.findings.length, 0);
    assert.ok(result.vendored.trees.some(tree => tree.path === "clang"));
  }
});

const runtimesCMake = [
  "project(Runtimes C CXX ASM)",
  'set(LLVM_SUPPORTED_RUNTIMES "libcxx;mismatch;third-party;runtime-only")',
  'set(LLVM_EXTERNAL_${canon_name}_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../${proj}")',
].join("\n");

function runtimeFixture(build = runtimesCMake) {
  const files = workspaceFixture(workspaceCMake +
    '\nset(LLVM_SUPPORTED_RUNTIMES "libcxx;mismatch;third-party;core-only")');
  files["runtimes/CMakeLists.txt"] = build;
  for (const path of ["libcxx", "mismatch", "core-only", "runtime-only", "libcxx/third-party", "libcxx/imported"]) {
    files[path + "/LICENSE.TXT"] = (path === "mismatch" || path === "libcxx/imported")
      ? "Separate upstream grant" : workspaceGrant + "Legacy notices follow.";
    files[path + "/CMakeLists.txt"] = "project(Component)";
    files[path + "/source.c"] = native;
  }
  return files;
}

test("declared LLVM runtimes with notices remain owned, while uncorroborated and embedded sources stay vendored", t => {
  const {repo, check} = tree(t, runtimeFixture());
  const cliResult = JSON.parse(execFileSync(process.execPath, [cli, "scan", "--include-vendored", repo, "--json"], {encoding: "utf8"}));
  const mcpResult = dispatchTool({}, "infra_scan_repo", {repoPath: repo, includeVendored: true});
  for (const result of [cliResult, mcpResult]) {
    assert.ok(result.findings.some(f => f.evidence.file === "libcxx/source.c"));
    assert.deepEqual(result.vendored.trees.map(tree => tree.path), [
      "clang/embedded", "core-only", "libcxx/imported", "libcxx/third-party",
      "mismatch", "other", "runtime-only", "third-party", "unmatched",
    ]);
    assert.ok(result.vendored.findings.some(f => f.evidence.file === "libcxx/imported/source.c"));
    check(result);
  }
});

test("LLVM runtime attribution fails closed if declaration or sibling mapping is ambiguous", t => {
  for (const build of [
    runtimesCMake.replace('/../', '/../../'),
    'message(STATUS [=[\n' + runtimesCMake + '\n]=])',
    'message(STATUS "hidden\n' + runtimesCMake.replaceAll('"', '\\"') + '\n")',
    '#[=[\n' + runtimesCMake + '\n]=]',
    runtimesCMake + '\nSeT( LLVM_SUPPORTED_RUNTIMES\t"other")',
    runtimesCMake.replace('"libcxx;', '"${runtime};'),
  ]) {
    const {repo} = tree(t, runtimeFixture(build));
    const result = scanRepository(repo);
    assert.ok(result.vendored.trees.some(tree => tree.path === "libcxx"));
    assert.ok(result.findings.some(f => f.evidence.file === "clang/source.c"));
  }
});

const shortGrant = [
  "LLVM System Interface Library",
  "-----------------------------",
  "",
  "Part of the LLVM Project, under the Apache License v2.0 with LLVM Exceptions.",
  "See https://llvm.org/LICENSE.txt for license information.",
  "SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception",
].join("\n");

function llvmNestedFixture() {
  const files = workspaceFixture(workspaceCMake + [
    "\nadd_subdirectory(include)",
    "if(LLVM_INCLUDE_TESTS)",
    "  add_subdirectory(utils/lit)",
    "endif()",
    "add_subdirectory(external)",
    "add_subdirectory(vendor)",
    "add_subdirectory(other)",  // No LLVM status without independent license evidence.
  ].join("\n"));
  files["llvm/include/CMakeLists.txt"] = "add_subdirectory(llvm)";
  files["llvm/include/llvm/CMakeLists.txt"] = "add_subdirectory(Support)";
  const components = {
    "llvm/utils/lit": workspaceGrant,
    "llvm/include/llvm/Support": shortGrant,
    "llvm/utils/unlisted": workspaceGrant,
    "llvm/external": "Unrelated external grant",
    "llvm/vendor": workspaceGrant,
    "llvm/other": "SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception",
    "llvm/utils/lit/embedded": "Embedded dependency license",
  };
  for (const [p, license] of Object.entries(components)) {
    files[p + "/LICENSE.TXT"] = license;
    files[p + "/CMakeLists.txt"] = "project(Component)";
    files[p + "/source.c"] = native;
  }
  return files;
}

test("a literal LLVM core path and project license keep nested components in product coverage", t => {
  const {repo, check} = tree(t, llvmNestedFixture());
  const fromCli = JSON.parse(execFileSync(process.execPath, [cli, "scan", "--include-vendored", repo, "--json"], {encoding: "utf8"}));
  const fromMcp = dispatchTool({}, "infra_scan_repo", {repoPath: repo, includeVendored: true});
  for (const result of [fromCli, fromMcp]) {
    for (const p of ["llvm/utils/lit", "llvm/include/llvm/Support"]) {
      assert.ok(result.findings.some(f => f.evidence.file === p + "/source.c"));
    }
    for (const p of ["llvm/utils/unlisted", "llvm/other", "llvm/external", "llvm/vendor", "llvm/utils/lit/embedded"]) {
      assert.ok(result.vendored.trees.some(v => v.path === p));
      assert.ok(!result.findings.some(f => f.evidence.file === p + "/source.c"));
    }
    check(result);
  }
});

test("an LLVM nested license does not override a missing or nonliteral build declaration", t => {
  for (const marker of [
    "# add_subdirectory(Support)",
    "add_subdirectory(${unknown})",
    "add_subdirectory(../llvm/Support)",
    "#[=[\nadd_subdirectory(Support)\n]=]",
    "message([=[\nadd_subdirectory(Support)\n]=])",
    "message(\nadd_subdirectory(Support)\n)",
  ]) {
    const files = llvmNestedFixture();
    files["llvm/include/llvm/CMakeLists.txt"] = marker;
    const {repo} = tree(t, files);
    const result = scanRepository(repo);
    assert.ok(result.vendored.trees.some(tree => tree.path === "llvm/include/llvm/Support"));
    assert.ok(result.findings.some(f => f.evidence.file === "llvm/utils/lit/source.c"));
  }
});

const lf = "first\nsecond\n";
const crlf = "first\r\nsecond\r\n";

function crlfFixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "infra-lfs-pin-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const put = (name, data) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };
  git("init", "--quiet", "--template=");
  git("config", "core.autocrlf", "false");
  for (const [path, content] of Object.entries(files)) put(path, content);
  git("add", "--", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  const verify = (path, bytes) => {
    const revision = beginRevision(root);
    if (bytes !== undefined) {
      put(path, bytes);
      revision.check(path, Buffer.from(bytes));
    }
    const skipped = Object.keys(files).filter(f => f.endsWith(".gitattributes")).map(path => ({ path }));
    return scanMetadata(revision, "native", null, { total:Object.keys(files).length, analyzed:bytes === undefined ? [] : [path], skipped }, [], {}, false);
  };
  return { git, put, verify, root, head:git("rev-parse", "HEAD") };
}

test("pinned CRLF materialization permits identical logical lines, not mixed bytes or text edits", t => {
  const f = crlfFixture(t, { ".gitattributes":"*.s text eol=crlf\n", "fixture.s":lf });
  assert.equal(f.verify("fixture.s", lf).commitSha, f.head);
  assert.equal(f.verify("fixture.s", lf).revisionVerification, undefined);
  const normalized = f.verify("fixture.s", crlf);
  assert.equal(normalized.commitSha, f.head);
  assert.deepEqual(normalized.revisionVerification, { scope:"analyzed-files", normalization:"pinned-crlf", normalizedFiles:1 });
  for (const bad of ["first\r\nsecond\n", "first\rsecond\r\n", "edited\r\nsecond\r\n", undefined]) {
    const result = f.verify("fixture.s", bad);
    assert.equal(result.commitSha, null);
    assert.equal(result.revisionVerification, undefined);
  }
  f.put(".gitattributes", "*.s text eol=crlf\n# working-tree change\n");
  assert.equal(f.verify("fixture.s", crlf).commitSha, null);
  rmSync(join(f.root, ".gitattributes"));
  assert.equal(f.verify("fixture.s", crlf).commitSha, null);
});

test("pinned nested wildcards work; untracked ancestry and info attributes do not authorize normalization", t => {
  const f = crlfFixture(t, { "fixtures/.gitattributes":"basic-*.crlf eol=crlf\n", "fixtures/basic-example.crlf":lf });
  assert.equal(f.verify("fixtures/basic-example.crlf", crlf).commitSha, f.head);
  f.put(".gitattributes", "*.crlf eol=crlf\n");
  assert.equal(f.verify("fixtures/basic-example.crlf", crlf).commitSha, null);

  const noRule = crlfFixture(t, { "fixture.s":lf });
  noRule.put(".git/info/attributes", "*.s text eol=crlf\n");
  assert.equal(noRule.verify("fixture.s", crlf).commitSha, null);
});

test("a committed filter attribute cannot authorize normalization", t => {
  const f = crlfFixture(t, { ".gitattributes":"*.s text eol=crlf filter=probe\n", "fixture.s":lf });
  // The marker would be created if the verifier ran the configured clean filter.
  f.git("config", "filter.probe.clean", "touch filter-invoked; cat");
  assert.equal(f.verify("fixture.s", crlf).commitSha, null);
  assert.equal(f.git("ls-files", "--others", "--", "filter-invoked"), "");
});

test("CLI verifies CRLF against HEAD attributes, not the staged index or local attributes", t => {
  const allow = "*.s text eol=crlf\n";
  const deny = "*.s -text\n";
  const cases = [[allow, deny, true], [deny, allow, false]];
  for (const [committed, staged, expected] of cases) {
    const f = crlfFixture(t, { ".gitattributes": committed, "fixture.s": lf });
    f.put(".gitattributes", staged);
    f.git("add", "--", ".gitattributes");
    const indexBefore = f.git("ls-files", "--stage");
    f.put(".gitattributes", committed);
    f.put("fixture.s", crlf);
    f.put(".git/info/attributes", staged);
    const meta = JSON.parse(execFileSync(process.execPath, [cli, "scan", f.root, "--json"],
      { encoding: "utf8" })).scanMeta;
    assert.equal(meta.commitSha, expected ? f.head : null);
    assert.equal(meta.revisionStatus, expected ? "analyzed-files-match" : "unverified-changes");
    assert.deepEqual(meta.revisionVerification, expected
      ? { scope: "analyzed-files", normalization: "pinned-crlf", normalizedFiles: 1 } : undefined);
    assert.equal(f.git("ls-files", "--stage"), indexBefore, "original index is untouched");
  }
});
