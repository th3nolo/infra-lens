import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/scanner.mjs";
import { exportMarkdown } from "../src/engine.mjs";
import { inspectGo } from "../src/go-evidence.mjs";

function scan(t, source, other = {}) {
  const dir = mkdtempSync(join(tmpdir(), "infra-service-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const files = { "go.mod": "module example.org/app\n", "main.go": source, ...other };
  for (const [path, content] of Object.entries(files)) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return scanRepository(dir, "sample");
}

const serve = 'http.ListenAndServe(":8080", handler)';
const rates = s => s.findings.filter(f => f.rule.id === "rate-limiting");
const skip = s => s.project.appliedRules.skipped.find(r => r.rule === "rate-limiting");
const call = body => 'package main\nimport "net/http"\nfunc main() {\n' + body + '\n}';

test("an HTTP serving call identifies a concrete listener and ignores construction alone", t => {
  for (const start of ["srv.Serve(listener)", "srv.ListenAndServe()", 'srv.ServeTLS(listener, cert, key)']) {
    const s = scan(t, call("srv := &http.Server{Handler: handler}\n" + start));
    assert.equal(s.project.kind, "service");
    assert.match(s.project.kindSignal, /main.go:5/);
    assert.deepEqual(s.evidence.goListeners[0].construction, { file: "main.go", line: 4 });
    assert.deepEqual(s.evidence.controlScopes[0].entrySignal, { file: "main.go", line: 5 });
  }
  const unused = scan(t, call("srv := &http.Server{}\n_ = srv"));
  assert.equal(unused.evidence.httpServer, false);
  assert.equal(unused.project.kind, "library");
});

test("gRPC, HTTP aliases, TLS and an embedded http.Server have distinct serving sites", () => {
  const examples = [
    ['import g "google.golang.org/grpc"', "srv := g.NewServer()\nsrv.Serve(l)", "gRPC"],
    ['import web "net/http"', "web.ListenAndServeTLS(addr, cert, key, mux)", "HTTP"],
    ['import web "net/http"', "web.Serve(ln, handler)", "HTTP"],
    ['import "net/http"\ntype Endpoint struct { http.Server }', "s.Serve(l)", "HTTP"],
  ];
  for (const [header, body, protocol] of examples) {
    const input = header + "\nfunc (s *Endpoint) start() {\n" + body + "\n}";
    const hits = inspectGo("api.go", input).listeners;
    assert.equal(hits.length, 1, input);
    assert.equal(hits[0].protocol, protocol);
    assert.equal(hits[0].role, "application");
  }
});

test("debug, metrics and admin listeners remain citable without enabling service rules", t => {
  for (const [body, role] of [
    ['if os.Getenv("PPROF") != "" { go func() { http.ListenAndServe(addr, nil) }() }', "debug"],
    ['http.ListenAndServe("localhost:6060", nil)', "debug"],
    ["http.Serve(listener, metricsMux)", "metrics"],
    ["http.ListenAndServe(adminAddress, mux)", "administrative"],
  ]) {
    const s = scan(t, call(body));
    assert.equal(s.evidence.goListeners[0].role, role);
    assert.equal(s.evidence.goListeners[0].line, 4);
    assert.equal(s.project.kind, "library");
    assert.equal(s.evidence.httpServer, false);
    assert.equal(s.evidence.controlScopes.length, 0);
    assert.equal(s.findings.length, 0);
  }
});

test("an optional diagnostic listener does not hide the API in the same file", t => {
  const input = 'package main\nimport ("net/http"; _ "net/http/pprof")\nfunc main(){\n' +
    'if profile { http.ListenAndServe(":6060", nil) }\n' + serve + "\n}";
  const s = scan(t, input, { "aaa.go": call("http.Serve(ln, metricsHandler)") });
  assert.match(s.project.kindSignal, /main.go:5/);
  assert.deepEqual(s.evidence.controlScopes.map(c => c.subject.entry), ["main.go"]);
  assert.equal(s.evidence.goListeners.length, 3);
});

test("ignore unrelated methods, comments, literal code, tests and a shadow package", t => {
  const input = 'package main\nimport http "example.org/http"\n' +
    '/* http.ListenAndServe(addr, nil) */\nvar text = `http.Server{}\nhttp.Serve(l, h)`' +
    '\nfunc main() { s := new(Other); s.Serve(l); http.ListenAndServe(addr, nil) }';
  const s = scan(t, input, { "main_test.go": call(serve), "testdata/api.go": call(serve) });
  assert.equal(s.project.kind, "library");
  assert.equal(s.evidence.goListeners.length, 0);
});

test("outer typed server survives conditional initialization, with a separate inner binding", () => {
  const src = 'import "google.golang.org/grpc"\nfunc run() {\nvar s *grpc.Server\n' +
    'if stats { s = grpc.NewServer(opt) } else { s = grpc.NewServer() }\n' +
    'if other { s := new(Other); s.Serve(l) }\ns.Serve(l)\n}';
  const sites = inspectGo("main.go", src).listeners;
  assert.equal(sites.length, 1);
  assert.equal(sites[0].protocol, "gRPC");
  assert.equal(sites[0].line, 6);
  assert.deepEqual(sites[0].declaration, { file: "main.go", line: 3 });
});

test("a server field, framework runner, and administrative alias keep separate roles", () => {
  const src = 'import ("net/http"; "github.com/gin-gonic/gin")\nfunc start() {\n' +
    'h.api = &http.Server{Handler: h}\ngo h.api.Serve(l)\n' +
    'admin := &http.Server{}\ngo func(){ server := admin; server.Serve(control) }()\n' +
    'app := gin.Default()\napp.Run(addr)\n}';
  const sites = inspectGo("start.go", src).listeners;
  assert.deepEqual(sites.map(h => [h.line, h.role]), [[4, "application"], [6, "administrative"], [8, "application"]]);
  assert.equal(sites[0].binding, "field");
  assert.equal(inspectGo("metrics/exp/serve.go", call(serve)).listeners[0].role, "metrics");
});

test("a Go service without a known limiter gets an explicit coverage skip", t => {
  const s = scan(t, call(serve));
  assert.equal(s.project.kind, "service");
  assert.equal(s.evidence.controls.rateLimit.status, "not-detected");
  assert.equal(rates(s).length, 0);
  assert.deepEqual(skip(s).entries, ["main.go"]);
  assert.match(skip(s).reason, /Go.*verification/);
  assert.ok(!s.project.appliedRules.applied.includes("rate-limiting"));
  assert.ok(s.project.appliedRules.applied.includes("observability-otel"));
  assert.ok(exportMarkdown(s).includes(skip(s).reason));
});

test("Go limiter imports and calls have different strength and never imply attachment", t => {
  for (const [path, alias, method] of [
    ["golang.org/x/time/rate", "rate", "NewLimiter"],
    ["golang.org/x/time/rate", "budget", "NewLimiter"],
    ["go.uber.org/ratelimit", "ratelimit", "New"],
    ["github.com/didip/tollbooth/v7", "tb", "LimitFuncHandler"],
  ]) {
    const source = 'import ("net/http"; ' + alias + ' "' + path + '")\nfunc main() {\n' +
      alias + "." + method + '("private-value")\n' + serve + "\n}";
    const s = scan(t, source);
    const control = s.evidence.controls.rateLimit;
    assert.equal(control.status, "configured");
    assert.deepEqual([control.file, control.line, control.excerpt], ["main.go", 3, alias + "." + method]);
    assert.equal(s.evidence.controlScopes[0].rateLimit.status, "unknown");
    assert.equal(rates(s).length, 0);
    assert.ok(!JSON.stringify(s).includes("private-value"));
    assert.match(exportMarkdown(s), /Limiter configured.*coverage unknown/);
  }
  const declared = scan(t, 'import "golang.org/x/time/rate"\n// rate.NewLimiter(1,2)\nvar l *rate.Limiter');
  assert.equal(declared.evidence.controls.rateLimit.status, "declared");
  assert.equal(declared.evidence.goLimiters.length, 1);
});

test("body, connection and RPC batch limits are separate from request-rate evidence", t => {
  const src = 'import ("net/http"; net "golang.org/x/net/netutil")\nfunc main() {\n' +
    'http.MaxBytesReader(w,r.Body,n)\nl := net.LimitListener(listener, limit)\n' +
    'svc.SetBatchLimits(size, bytes)\nhttp.Serve(l, handler)\n}';
  const s = scan(t, src);
  assert.deepEqual(s.evidence.requestBounds.map(x => [x.kind, x.line]), [["body bytes", 3], ["connections", 4], ["batch", 5]]);
  assert.equal(s.evidence.controls.rateLimit.status, "not-detected");
  assert.equal(rates(s).length, 0);
  assert.match(exportMarkdown(s), /batch at .main\.go:5.*Request rate remains unverified/);
});

test("a background Go limiter cannot suppress or supply evidence for a sibling Node entry", t => {
  const s = scan(t, call(serve), {
    "worker.go": 'import "golang.org/x/time/rate"\nvar limiter = rate.NewLimiter(100, 1)',
    "api.js": 'const http = require("http"); http.createServer(handle).listen(80);',
  });
  assert.equal(s.evidence.controls.rateLimit.file, "worker.go");
  assert.deepEqual(rates(s).map(f => f.subject.entry), ["api.js"]);
  assert.deepEqual(skip(s).entries, ["main.go"]);
  assert.ok(s.project.appliedRules.applied.includes("rate-limiting"));
  assert.ok(s.evidence.controlScopes.every(c => !c.rateLimit.signal));
});

test("unsupported entry languages skip the absence check independently", t => {
  const s = scan(t, "package helper", { "Startup.cs": "var b = WebApplication.CreateBuilder(args);" });
  assert.equal(s.project.kind, "service");
  assert.deepEqual(skip(s).entries, ["Startup.cs"]);
  assert.match(skip(s).reason, /does not cover/);
  assert.equal(rates(s).length, 0);
});

test("embedded engines retain import and open citations without external graph nodes", t => {
  const src = [
    'import (', '  kv "github.com/syndtr/goleveldb/leveldb"', '  "github.com/cockroachdb/pebble/v2"',
    '  bolt "go.etcd.io/bbolt"', '  "github.com/dgraph-io/badger/v4"', ')',
    'func run() {', 'kv.OpenFile(location, nil)', 'pebble.Open(location, opts)',
    'bolt.Open(path, mode, nil)', 'badger.Open(opts)', '}',
  ].join("\n");
  const s = scan(t, src);
  const hits = s.evidence.embeddedStores;
  assert.deepEqual(hits.map(h => [h.engine, h.kind, h.line, h.importedAt.line]), [
    ["LevelDB", "open", 8, 2], ["Pebble", "open", 9, 3], ["bbolt", "open", 10, 4], ["Badger", "open", 11, 5],
  ]);
  assert.ok(hits.every(h => h.file === "main.go" && h.component === "."));
  assert.equal(s.evidence.datastore, true);
  assert.deepEqual(s.evidence.files.datastore, ["main.go"]);
  assert.ok(!s.environments.detected.nodes.some(n => /^db-|^queue-/.test(n.id)));
  const report = exportMarkdown(s);
  assert.match(report, /embedded LevelDB, embedded Pebble/);
  assert.match(report, /Embedded Pebble .*open at .main\.go:9/);
  assert.match(report, /Confirm which engine is active/);
});

test("imports alone stay tentative, unrelated Open calls and test-only stores stay out", t => {
  const imports = 'import (\n_ "github.com/boltdb/bolt"\n_ "github.com/cockroachdb/pebble"\n)';
  const s = scan(t, imports + '\n// pebble.Open(a, b)\nfunc main(){ fs.Open(path) }');
  assert.deepEqual(s.evidence.embeddedStores.map(h => [h.engine, h.kind, h.line]), [
    ["BoltDB", "import", 2], ["Pebble", "import", 3],
  ]);
  const empty = scan(t, 'import "example.org/pebble"\nfunc run(){ pebble.Open(db) }', { "db_test.go": imports });
  assert.equal(empty.evidence.datastore, false);
  assert.deepEqual(empty.evidence.embeddedStores, []);
  assert.match(exportMarkdown(empty), /Datastores and messaging\*\* Not detected/);
});

test("Redis needs a driver, endpoint or image signal", t => {
  const present = s => s.environments.detected.nodes.some(n => n.id === "queue-redis");
  const named = scan(t, "package main", {
    "go.mod": "module example.com/redis\n",
    "compose.yml": "services:\n  app:\n    image: example/redis-mock\n    labels:\n      title: redis\n",
  });
  assert.equal(present(named), false);
  for (const config of [
    { "go.mod": "module example.com/server\nrequire github.com/redis/go-redis/v9 v9.1.0\n" },
    { "requirements.txt": "redis==4.5.1\n" },
    { "compose.yaml": "services:\n  cache:\n    image: redis:7\n" },
    { "compose.yaml": 'services:\n  api:\n    environment:\n      CACHE_URL: "redis://cache:6379"\n' },
    { "compose.yaml": "services:\n  api:\n    environment:\n      CACHE_URL: redis://cache:6379\n" },
  ]) assert.equal(present(scan(t, "package main", config)), true);
});

test("local aliases cannot turn unrelated methods into package calls", t => {
  const s = scan(t, [
    'import ("net/http"; "golang.org/x/time/rate"; "go.etcd.io/bbolt")',
    'func start() {', 'http := otherHTTP', 'rate := otherRate', 'bbolt := otherDB',
    'http.ListenAndServe(addr, nil)', 'rate.NewLimiter(1, 2)', 'bbolt.Open(path)', '}',
  ].join("\n"));
  assert.equal(s.evidence.httpServer, false);
  assert.equal(s.evidence.controls.rateLimit.status, "declared");
  assert.equal(s.evidence.embeddedStores[0].kind, "import");
});

test("tracing order uses the selected serving call even when a debug listener runs first", t => {
  const code = call('go http.ListenAndServe(":6060", nil); otel.SetTracerProvider(tp); ' + serve);
  const s = scan(t, code);
  assert.equal(s.evidence.controlScopes[0].otel.status, "attached");
  const late = scan(t, call(serve + "; otel.SetTracerProvider(tp)"));
  assert.equal(late.evidence.controlScopes[0].otel.status, "unknown");
});

test("chained serving calls, default routes and server-specific methods give distinct signals", () => {
  for (const [pkg, body] of [
    ["github.com/gin-gonic/gin", 'gin.Default().Run(":8080")'],
    ["google.golang.org/grpc", "grpc.NewServer().Serve(l)"],
    ["net/http", "(&http.Server{Handler: router}).ListenAndServe()"],
    ["github.com/labstack/echo/v4", "echo.New().Start(addr)"],
    ["github.com/gofiber/fiber/v2", "fiber.New().Listen(addr)"],
  ]) {
    const hits = inspectGo("api.go", 'import "' + pkg + '"\nfunc main(){ ' + body + ' }').listeners;
    assert.deepEqual(hits.map(h => h.role), ["application"], body);
  }
  const input = 'import ("net/http"; _ "net/http/pprof")\nfunc main(){\n' +
    'http.ListenAndServe(":6060", nil)\nhttp.HandleFunc("/api", handle)\nhttp.ListenAndServe(addr, nil)\n}';
  assert.deepEqual(inspectGo("api.go", input).listeners.map(h => h.role), ["debug", "application"]);
  const unrelated = call("server := &http.Server{}; server.Run(other)");
  assert.equal(inspectGo("api.go", unrelated).listeners.length, 0);
});
