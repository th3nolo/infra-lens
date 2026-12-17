import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { getNodeInternals, listDrillableNodes } from "../src/core.mjs";
import { scanRepository } from "../src/scanner.mjs";
import { createBuildOverview } from "../src/build-overview.mjs";

function scan(t, files) {
  const root = mkdtempSync(join(tmpdir(), "infra-lens-go-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return scanRepository(root, "sample");
}

function validate(t, spec) {
  const root = mkdtempSync(join(tmpdir(), "infra-lens-go-spec-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "scan.json");
  writeFileSync(file, JSON.stringify(spec));
  const validator = fileURLToPath(new URL("../../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [validator, file, "--strict"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

const moduleFiles = {
  "go.mod": "module example.test/shop\n",
  "cmd/srv/main.go": 'package main\nimport (\n web "example.test/shop/pkg/api"\n)\nfunc main(){ web.Serve() }',
  "internal/domain/item.go": "package domain\ntype Item struct{}",
  "internal/store/store.go": 'package store\nimport "example.test/shop/internal/domain"\nvar I domain.Item',
  "pkg/api/serve.go": 'package api\nimport (\n h "net/http"\n "example.test/shop/internal/store"\n)\nfunc Serve(){ h.HandleFunc("/", index) }',
  "pkg/api/setup.go": 'package api\nimport _ "example.test/shop/internal/store"',
};

test("#45 Go package nodes and import edges cite product source at file and line", t => {
  const spec = scan(t, moduleFiles);
  const { nodes, edges } = spec.environments.detected;
  const ids = new Map(nodes.map(n => [n.id, n.location]));
  assert.deepEqual(nodes.map(n => n.location).sort(), ["cmd/srv", "internal/domain", "internal/store", "pkg/api"]);
  assert.equal(spec.project.repos.length, 4);
  assert.equal(spec.evidence.go.packageCount, 4);
  assert.equal(spec.evidence.go.importCount, 3);
  assert.deepEqual(edges.map(e => [ids.get(e.from), ids.get(e.to)]).sort(), [
    ["cmd/srv", "pkg/api"], ["internal/store", "internal/domain"], ["pkg/api", "internal/store"],
  ]);
  const edge = edges.find(e => ids.get(e.from) === "cmd/srv");
  assert.equal(edge.kind, "go-import");
  assert.equal(edge.file, "cmd/srv/main.go:3");
  assert.equal(edge.target, "example.test/shop/pkg/api");
  const imported = spec.evidence.go.imports.find(e => e.fromDir === "pkg/api");
  assert.deepEqual(imported.sites, [
    { file: "pkg/api/serve.go", line: 4 }, { file: "pkg/api/setup.go", line: 2 },
  ]);
  for (const n of nodes) {
    assert.ok(n.files.some(path => path.endsWith(".go")));
    assert.equal(n.go.importPath, "example.test/shop/" + n.location);
  }
  assert.match(spec.markdownSections[0].md, /4 Go packages/);
  validate(t, spec);
});

test("#43 Go roles cite declarations or registrations even without a recognized server", t => {
  const spec = scan(t, moduleFiles);
  const entry = spec.environments.detected.nodes.find(n => n.location === "cmd/srv");
  assert.ok(entry, "missing command package");
  const detail = getNodeInternals(spec, "detected", entry.id);
  assert.ok(detail.found);
  const packages = Object.fromEntries(detail.internalNodes.map(n => [n.location, n]));
  assert.equal(packages["cmd/srv"].go.role, "command");
  assert.equal(packages["internal/domain"].go.role, "library");
  assert.equal(packages["internal/store"].go.role, "storage");
  assert.equal(packages["pkg/api"].go.role, "handler");
  assert.equal(packages["pkg/api"].go.evidence.file, "pkg/api/serve.go");
  assert.equal(packages["pkg/api"].go.evidence.line, 6);
  assert.doesNotMatch(JSON.stringify(detail.view), /Routes & Controllers|Domain Services/);
});

test("#45 Go imports respect module boundaries, aliases and comments", t => {
  const spec = scan(t, {
    "go.mod": 'module "example.test/shop" // root\n',
    "main.go": 'package main\n/* import "example.test/shop/a" */\nimport . `example.test/shop/b`\nconst s = `\nimport "example.test/shop/a"\n`',
    "a/a.go": 'package a\nimport ("example.test/shopper/b"; _ "example.test/shop/nested/x")',
    "b/b.go": 'package b\nimport /* c */ alias "example.test/shop/a"',
    "nested/go.mod": "module example.test/nested\n",
    "nested/x/x.go": 'package x\nimport "example.test/nested/y"',
    "nested/y/y.go": 'package y',
    "a/a_test.go": 'package a_test\nimport "example.test/shop/b"',
    "tests/dummy.go": 'package dummy\nimport "example.test/shop/b"',
  });
  assert.deepEqual(spec.evidence.go.imports.map(e => [e.fromDir, e.toDir, e.file]).sort(), [
    [".", "b", "main.go:3"], ["b", "a", "b/b.go:2"], ["nested/x", "nested/y", "nested/x/x.go:2"],
  ]);
  assert.equal(spec.evidence.go.packageCount, 5);
  validate(t, spec);
});

test("#43 neutral Go labels, gRPC registrations and storage imports survive mixed sources", t => {
  const spec = scan(t, {
    "go.mod": "module example.test/rpc",
    "cmd/tasks/task.go": "package tasks\n// http.HandleFunc(\"/\", foo)",
    "internal/app/app.go": 'package app\nconst a = `http.HandleFunc("/", foo)`',
    "internal/q/write.go": 'package q\nimport db "database/sql"',
    "rpc/register.go": 'package rpc\nimport pb "example.test/proto"\nfunc attach() { pb.RegisterOrdersServer(s, orders) }',
    "cmd/server/main.go": 'package main\nimport "net/http"\nfunc main(){ http.ListenAndServe(":8080", nil) }',
  });
  const roles = Object.fromEntries(spec.environments.detected.nodes.filter(n => n.go).map(n => [n.location, n.go.role]));
  assert.deepEqual(roles, {
    "cmd/tasks": "library", "internal/app": "library", "internal/q": "storage", "rpc": "handler", "cmd/server": "command",
  });
  assert.ok(spec.views["current-api"].nodes.some(n => n.location === "cmd/server" && n.go.role === "command"));
  assert.doesNotMatch(JSON.stringify(spec.views), /Routes & Controllers|Domain Services/);
  validate(t, spec);
});

test("#43 JS routes and services retain their labels without assigning roles from cmd or internal", t => {
  const spec = scan(t, {
    "package.json": '{"name":"svc"}',
    "app.js": 'import express from "express";',
    "routes/r.js": "", "controllers/c.js": "", "services/s.js": "", "cmd/run.js": "", "internal/util.js": "",
  });
  const nodes = spec.views["current-api"].nodes;
  assert.deepEqual(nodes.find(n => n.label === "Routes & Controllers").files.sort(), ["controllers/c.js", "routes/r.js"]);
  assert.deepEqual(nodes.find(n => n.label === "Domain Services").files, ["services/s.js"]);
});

test("#45 large Go modules collapse by first segment with exact package drilldown", t => {
  const files = { ...moduleFiles };
  for (let i = 0; i < 48; i++) {
    const name = "m" + i;
    files["internal/" + name + "/part.go"] = 'package ' + name + '\nimport "example.test/shop/pkg/api"';
  }
  const spec = scan(t, files);
  const { nodes, edges } = spec.environments.detected;
  assert.deepEqual(nodes.map(n => n.location).sort(), ["cmd", "internal", "pkg"]);
  const dirs = new Map(nodes.map(n => [n.id, n.location]));
  assert.equal(spec.project.repos.length, 52);
  assert.equal(spec.evidence.go.packageCount, 52);
  assert.equal(spec.evidence.go.importCount, 51);
  assert.equal(spec.evidence.go.imports.length, 51);
  assert.equal(listDrillableNodes(spec).length, 3);
  const groups = nodes.map(n => getNodeInternals(spec, "detected", n.id));
  const children = groups.flatMap(g => g.internalNodes);
  assert.equal(children.length, 52);
  assert.equal(new Set(children.map(n => n.location)).size, 52);
  assert.equal(children.find(n => n.location === "cmd/srv").go.role, "command");
  assert.equal(groups.find(g => g.parentNode.location === "internal").edges[0].file, "internal/store/store.go:2");
  assert.ok(edges.some(e => dirs.get(e.from) === "cmd" && dirs.get(e.to) === "pkg"));
  assert.equal(edges.find(e => dirs.get(e.from) === "internal").importCount, 48);
  validate(t, spec);
});

test("#45 a wide Go graph keeps every first-segment drilldown in a bounded navigator", t => {
  const files = { "go.mod":"module example.test/m" };
  for (let i=0; i<22; i++) {
    files["g"+i+"/a/p.go"]='package a\nimport "example.test/m/g'+((i+1)%22)+'/b"';
    files["g"+i+"/b/p.go"]="package b";
  }
  const s=scan(t,files);
  const env=s.environments.detected;
  const overview=createBuildOverview(env,"sample");
  assert.ok(overview);
  const root=overview.page();
  assert.equal(root.children.pages,3);
  const views=new Set();
  for (let i=0; i<root.children.pages; i++) {
    const {nodes}=overview.page({page:i}).diagram;
    assert.ok(nodes.length<=9);
    for (const n of nodes) if (n.childViewId) views.add(n.childViewId);
  }
  assert.equal(views.size,22);
  for (const id of views) assert.equal(s.views[id].nodes.length,2);
  validate(t,s);
});

test("#43 HTTP roles require a registration on net/http or a known ServeMux", t => {
  const spec = scan(t, {
    "go.mod": "module example.test/server",
    "one/one.go": 'package one\nimport h "net/http"\nfunc bind() { mux := h.NewServeMux(); mux.HandleFunc("/", index) }',
    "two/two.go": 'package two\nimport . "net/http"\nfunc bind() { HandleFunc("/", index) }',
    "three/three.go": 'package three\nimport "net/http"\nfunc f(req *http.Request) { metrics.Handle(req) }',
    "four/four.go": 'package four\nimport "net/http"\nfunc bind(m *http.ServeMux) { m.Handle("/", handler) }',
    "five/five.go": 'package five\nimport "net/http"\nfunc f(){ http.HandleFunc /* route */ ("/", h) }',
  });
  const roles = new Map(spec.project.repos.map(p => [p.location, p.go.role]));
  assert.deepEqual([...roles].sort(), [["five", "handler"], ["four", "handler"], ["one", "handler"], ["three", "library"], ["two", "handler"]]);
});

test("#45 unresolved import aliases never invent an owner; non-Go fallback inventory remains", t => {
  const spec = scan(t, {
    "go.mod": "module example.test/root",
    "cmd/main.go": 'package main\nimport "example.test/shared"',
    "a/go.mod": "module example.test/shared", "a/a.go": "package a",
    "b/go.mod": "module example.test/shared", "b/b.go": "package b",
    "sidecar/Dockerfile": "FROM scratch",
  });
  assert.equal(spec.evidence.go.packageCount, 3);
  assert.deepEqual(spec.evidence.go.imports, []);
  assert.ok(spec.project.repos.some(r => r.location === "sidecar"));
  validate(t, spec);
});

test("#66 mixed-language helpers belong to their nearest Go package without inventing a root", t => {
  const spec = scan(t, {
    "sub/go.mod": "module example.test/sub\n",
    "sub/main.go": "package main\nfunc main() {}",
    "sub/helper.py": "VALUE = 1",
    "sub/scripts/schema.py": "VALUE = 2",
    "sub/ui/package.json": '{"name":"ui"}',
    "sub/ui/tool.js": "const value = 3;",
  });
  const nodes = spec.environments.detected.nodes;
  assert.equal(nodes.some(n => n.location === "."), false);
  assert.equal(spec.project.repos.some(n => n.location === "."), false);
  const owner = nodes.find(n => n.location === "sub");
  assert.equal(owner.go.importPath, "example.test/sub");
  assert.deepEqual(owner.files.slice().sort(), ["sub/helper.py", "sub/main.go", "sub/scripts/schema.py"]);
  assert.ok(nodes.some(n => n.location === "sub/ui" && !n.go));
  assert.equal(spec.evidence.go.importCount, 0);
  validate(t, spec);
});

test("#66 genuinely unowned sources still get an inferred root", t => {
  const spec = scan(t, {
    "root.py": "VALUE = 1",
    "sub/go.mod": "module example.test/sub\n",
    "sub/main.go": "package main\nfunc main() {}",
    "sub/helper.py": "VALUE = 2",
  });
  const nodes = spec.environments.detected.nodes;
  assert.deepEqual(nodes.find(n => n.location === ".").files, ["root.py"]);
  assert.ok(nodes.find(n => n.location === "sub").files.includes("sub/helper.py"));
  validate(t, spec);
});
