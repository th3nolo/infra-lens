import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeBlastRadius, dispatchTool } from "../src/engine.mjs";
import { scanRepository } from "../src/scanner.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const blast = (spec, nodeId, args = {}) => dispatchTool(spec, "infra_blast_radius", { nodeId, ...args });
const impacts = result => [...result.directImpacted, ...result.transitiveImpacted];
const evidence = (file, line, excerpt) => ({ file, line, kind: "manifest", excerpt });
const graph = (ids, edges) => ({
  defaultEnv: "prod",
  environments: { prod: { nodes: ids.map(id => ({ id })), edges } },
});

function fixture(t, sources) {
  const dir = mkdtempSync(join(tmpdir(), "infra-impact-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const repo = join(dir, "repo");
  for (const [name, value] of Object.entries(sources)) {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    writeFileSync(join(repo, name), value);
  }
  return { repo, path: join(dir, "snapshot.json") };
}

function assertHop(row) {
  assert.ok(row.via);
  const { from, to, label } = row.edge;
  assert.deepEqual([from, to], row.direction === "upstream" ? [row.id, row.via] : [row.via, row.id]);
  assert.equal(label, row.edgeLabel);
  if (row.inferred) {
    assert.ok(row.reason.trim());
    assert.equal(row.evidence, undefined);
  } else {
    assert.ok(row.evidence.file && row.evidence.line > 0 && row.evidence.excerpt && row.evidence.kind);
  }
}

test("each hop keeps the declared direction, recorded owner and only that node's findings", () => {
  const edges = [
    { from: "api", to: "db", label: "SQL", evidence: evidence("app.json", 4, '  "db": "sql"') },
    { from: "ui", to: "api", label: "HTTPS", inferred: true, reason: "Inferred client boundary" },
    { from: "api", to: "sibling", label: "Other" },
  ];
  const spec = graph(["ui", "api", "db", "sibling"], edges);
  spec.environments.prod.nodes[1].owner = "@org/api";
  spec.findings = [
    { id: "A", sev: "medium", nodeIds: ["ui", "api", "api"] },
    { id: "B", sev: "high", nodeIds: ["api"] },
    { id: "C", sev: "low", nodeIds: ["sibling"] },
  ];
  const copy = structuredClone(spec);
  const res = blast(spec, "db");
  assert.deepEqual(res.impactedNodeIds, ["db", "api", "ui"]);
  const [api, ui] = impacts(res);
  for (const row of [api, ui]) assertHop(row);
  assert.deepEqual(api.evidence, edges[0].evidence);
  assert.equal(api.owner, "@org/api");
  assert.equal(ui.owner, "no owner recorded");
  assert.equal(ui.reason, edges[1].reason);
  assert.equal(ui.via, "api");
  assert.deepEqual(api.findings, [{ id: "B", sev: "high" }, { id: "A", sev: "medium" }]);
  assert.deepEqual(ui.findings, [{ id: "A", sev: "medium" }]);
  assert.deepEqual(res.linkedFindings.map(f => f.id), ["B", "A"]);
  assert.deepEqual(spec, copy);
});

test("isolated nodes, self-edges, missing endpoints and inferred-only callers do not certify safety", () => {
  const spec = graph(["alone", "self", "unknown", "api", "db"], [
    { from: "self", to: "self", evidence: evidence("self", 1, "self") },
    { from: "unknown", to: "self", inferred: true, reason: "Hypothesis" },
    { from: "missing", to: "alone" },
    { from: "api", to: "db", evidence: evidence("app", 2, "use db") },
  ]);
  const result = blast(spec, "alone");
  assert.deepEqual(result.impactedNodeIds, ["alone"]);
  assert.deepEqual(result.notVerified, ["alone", "self", "unknown", "api"]);
  assert.equal(result.notVerifiedReason, "no dependents observed");
  assert.deepEqual(result.unaffectedNodeIds, ["db"]);
  assert.equal(result.summary.notVerifiedCount, 4);
  assert.equal(result.summary.unaffectedCount, 1);
  assert.deepEqual(blast(spec, "lost").unaffectedNodeIds, []);
  assert.equal(blast(spec, "alone", { view: "unknown" }).found, false);
});

test("a cycle terminates, returns each node once and never walks into a sibling", () => {
  const spec = graph(["a", "b", "c", "d", "e", "sibling"], [
    { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" },
    { from: "d", to: "c" }, { from: "e", to: "d" }, { from: "d", to: "sibling" },
  ]);
  const result = blast(spec, "a");
  assert.deepEqual(result.impactedNodeIds, ["a", "b", "c", "d", "e"]);
  const hops = new Map(impacts(result).map(x => [x.id, x]));
  for (const row of hops.values()) {
    assertHop(row);
    const seen = new Set();
    for (let id = row.id; id !== "a"; id = hops.get(id).via) {
      assert.ok(!seen.has(id));
      seen.add(id);
    }
  }
});

test("legacy edges keep known locations, explicit inferences take precedence, and no quote is invented", () => {
  const spec = graph(["a", "b", "c", "d"], [
    { from: "a", to: "b", file: "mod/Makefile:17", kind: "obj-y" },
    { from: "b", to: "c", evidence: evidence("a", 1, "ignored"), inferred: true, reason: "Topology guess" },
    { from: "c", to: "d", label: "SQL" },
  ]);
  const rows = impacts(blast(spec, "a"));
  rows.forEach(assertHop);
  assert.equal(rows[0].reference.file, "mod/Makefile");
  assert.equal(rows[0].reference.line, 17);
  assert.match(rows[0].reason, /no excerpt/i);
  assert.equal(rows[1].reason, "Topology guess");
  assert.equal(rows[2].inferred, true);
  assert.ok(!JSON.stringify(rows).includes("ignored"));
});

test("native links cite physical continuation lines without following comments or #include", t => {
  const make = "obj-y += \\\r\n  bus/  # ghost/\r\n# obj-y += ghost/\r\n#include ghost/\r\n";
  const { repo, path } = fixture(t, {
    "Makefile": make, "bus/Kbuild": "obj-y += driver/\n", "bus/driver/file.c": "int main(void) {}\n",
    "ghost/unused.c": "int unused;\n",
  });
  const plain = scanRepository(repo);
  const spec = scanRepository(repo, "demo", "", { includeExcerpts: true });
  const env = spec.environments.detected;
  const start = env.nodes.find(n => n.location === ".").id;
  const ghost = env.nodes.find(n => n.location === "ghost").id;
  assert.ok(!env.edges.some(e => e.to === ghost));
  const result = blast(spec, start);
  assert.deepEqual(impacts(result).map(x => x.hop), [1, 2]);
  const [bus, driver] = impacts(result);
  assertHop(bus);
  assertHop(driver);
  assert.equal(bus.evidence.file, "Makefile");
  assert.equal(bus.evidence.line, 2);
  assert.ok(bus.evidence.excerpt.includes("  bus/  # ghost/") && make.includes(bus.evidence.excerpt));
  assert.equal(driver.evidence.file, "bus/Kbuild");
  assert.ok(!JSON.stringify(plain).includes("  bus/  # ghost/"));
  const baseId = plain.environments.detected.nodes.find(n => n.location === ".").id;
  assert.match(impacts(blast(plain, baseId))[0].reason, /no excerpt/i);
  writeFileSync(path, JSON.stringify(spec));
  rmSync(repo, { recursive: true });
  const cliResult = (...more) => execFileSync(process.execPath, [cli, "blast-radius", "--spec", path, "--node", start, ...more], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.deepEqual(JSON.parse(cliResult("--json")), result);
  const rows = cliResult("--ndjson").trim().split("\n").map(s => JSON.parse(s));
  assert.equal(rows[1].evidence.excerpt, bus.evidence.excerpt);
  assert.match(cliResult("--tsv"), /Makefile:2/);
});

test("manifest citation points to the dependency, not a comment or description, and owner is explicit", t => {
  const { repo } = fixture(t, {
    "package.json": '{\n  "name":"demo","description":"redis", "owner":"@org/platform",\n  "dependencies":{\n    "pg": "8.0.0"\n  }\n}',
    "app.js": "export const x = 0;",
    "compose.yml": "# redis: a comment only\nservices:\n  app:\n    build: . # mysql2\n",
    "db.tf": "/*\nresource \"aws_dynamodb_table\" \"unused\" {}\n*/\n",
  });
  const spec = scanRepository(repo, "demo", "", { includeExcerpts: true });
  const view = spec.environments.detected;
  const pkg = view.nodes.find(n => n.location === ".");
  const result = blast(spec, pkg.id);
  assert.equal(result.origin.owner, "@org/platform");
  assert.equal(result.origin.ownerSource.file, "package.json");
  assert.deepEqual(view.edges.filter(e => e.label === "Data Access" || e.label === "Async Queue").map(e => e.to), ["db-pg"]);
  const pg = impacts(result).find(n => n.id === "db-pg");
  assert.equal(pg.evidence.line, 4);
  assert.equal(pg.evidence.kind, "manifest");
  assert.match(pg.evidence.excerpt, /"pg"/);
});

test("Nginx evidence keeps unquoted URLs and include globs while ignoring commented directives", t => {
  const { repo } = fixture(t, {
    "nginx.conf": [
      "# proxy_pass http://unused;",
      "server {",
      "  include /etc/nginx/conf.d/*.conf;",
      "  proxy_pass https://backend/v1; # proxy_buffering off;",
      "}",
    ].join("\n"),
  });
  const spec = scanRepository(repo, "demo", "");
  const finding = spec.findings.find(f => f.rule.id === "nginx-proxy-buffering");
  assert.ok(finding);
  assert.equal(finding.evidence.line, 4);
  assert.equal(finding.evidence.detail, "proxy_pass https://backend/v1;");
});

test("CODEOWNERS priority, last match, explicit unassignment and multiple recorded contacts", t => {
  const { repo } = fixture(t, {
    ".github/CODEOWNERS": "* @org/base\n/apps/api/ @org/team @reviewer # last match\n/apps/tool/package.json\n",
    "CODEOWNERS": "* @wrong\n", "docs/CODEOWNERS": "* @also-wrong\n",
    "apps/api/package.json": '{"name":"api"}', "apps/tool/package.json": '{"name":"tool"}',
    "apps/other/package.json": '{"name":"other"}',
  });
  const spec = scanRepository(repo, "demo", "", { kind: "service" });
  const rows = impacts(blast(spec, "client"));
  const api = rows.find(n => n.id === "pkg-api");
  assert.equal(api.owner, "@org/team @reviewer");
  assert.equal(api.ownerSource.file, ".github/CODEOWNERS");
  assert.equal(api.ownerSource.line, 2);
  assert.equal(rows.find(n => n.id === "pkg-tool").owner, "no owner recorded");
  assert.equal(rows.find(n => n.id === "pkg-other").owner, "@org/base");
});

test("service, CI, proxy and child-view heuristics say why, with view taking precedence over env", t => {
  const { repo } = fixture(t, {
    "package.json": '{"name":"app"}', "index.js": "http.createServer(fn);",
    "routes/list.js": "export const list = [];", "nginx.conf": "server {}",
    ".github/workflows/test.yml": "jobs:\n  test: {}\n",
  });
  const spec = scanRepository(repo, "demo", "", { includeExcerpts: true });
  const env = spec.environments.detected;
  const view = env.nodes.find(n => n.childViewId).childViewId;
  for (const e of [...env.edges, ...spec.views[view].edges]) {
    assert.equal(e.inferred, true);
    assert.ok(e.reason.trim());
  }
  const res = blast(spec, "server", { env: "detected", view });
  assert.deepEqual(res, computeBlastRadius(spec, view, "server"));
  assert.equal(res.viewKey, view);
  impacts(res).forEach(assertHop);
  assert.ok(impacts(res).every(n => n.inferred));
});

test("a cycle retains the correct directional predecessor for a longer downstream walk", () => {
  const spec = graph(["a", "b", "c", "d"], [
    { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "c", to: "d" },
  ]);
  const result = blast(spec, "a");
  const rows = new Map(impacts(result).map(row => [row.id, row]));
  assert.equal(rows.size, 3);
  assert.equal(rows.get("c").direction, "upstream");
  const path = ["d"];
  for (let hop = 3; hop > 0; hop--) {
    const row = rows.get(path.at(-1));
    const step = row.direction === "downstream" ? row : row.alternateHop;
    assertHop({ ...step, id: row.id });
    assert.equal(step.direction, "downstream");
    assert.equal(step.hop, hop);
    path.push(step.via);
  }
  assert.deepEqual(path, ["d", "c", "b", "a"]);
});

test("parallel edges prefer a recorded declaration, and absent evidence never verifies a dependent", () => {
  const ref = evidence("pkg/Makefile", 8, null);
  const spec = graph(["a", "b", "c"], [
    { from: "a", to: "b", label: "guess", inferred: true, reason: "heuristic" },
    { from: "a", to: "b", label: "rule", evidence: ref },
    { from: "b", to: "c", evidence: { ...evidence("x", 2, "not a declaration"), kind: "absent" } },
  ]);
  const result = blast(spec, "a");
  assert.deepEqual(result.impactedEdgeKeys, ["a->b", "b->c"]);
  assert.deepEqual(result.notVerified, ["a", "c"]);
  assert.equal(result.directImpacted[0].reference.line, 8);
  assert.equal(result.transitiveImpacted[0].inferred, true);
  assert.ok(!JSON.stringify(result).includes("not a declaration"));
});

test("a commented transport, #include or driver-like package name cannot create an impact", t => {
  const { repo } = fixture(t, {
    "Makefile": "obj-y += main.o\n",
    "main.c": '#include "@modelcontextprotocol/sdk"\n// new StdioServerTransport()\nint main(void) {}\n',
    "helper.rs": "/* TcpListener::bind(addr) */\n",
    "package.json": JSON.stringify({
      name: "demo", dependencies: { "redis-mock": "1", "postgres-fixtures": "1" }, devDependencies: { pg: "1" },
    }),
  });
  const spec = scanRepository(repo, "demo", "", { includeExcerpts: true });
  assert.ok(!spec.environments.detected.edges.some(e => e.from === "client" || /^(queue|db)-/.test(e.to)));
});

test("a C library's standard I/O header and helper names are not an MCP transport", t => {
  const { repo } = fixture(t, {
    "Makefile": "obj-y += main.o\n",
    "package.json": '{"name":"mcp-helpers"}',
    "main.c": "#include <stdio.h>\nvoid stdio_flush(void) {}\n",
  });
  const spec = scanRepository(repo);
  assert.equal(spec.project.kind, "library");
  assert.ok(!spec.environments.detected.edges.some(e => e.from === "client"));
  writeFileSync(join(repo, "main.c"), 'const char *protocol = "jsonrpc";\n');
  const positive = scanRepository(repo);
  assert.equal(positive.project.kind, "mcp-server");
  assert.ok(positive.environments.detected.edges.some(e => e.from === "client" && e.inferred));
});

test("the MCP name fallback recognizes real transport signals before and after the root manifest", t => {
  for (const path of ["app.js", "src/host.js"]) {
    const { repo } = fixture(t, {
      "package.json": '{"name":"demo","bin":{"demo-mcp":"app.js"}}',
      [path]: 'const transport = "stdio";\n',
    });
    assert.equal(scanRepository(repo).project.kind, "mcp-server");
    writeFileSync(join(repo, path), '// transport = "stdio"\n');
    assert.equal(scanRepository(repo).project.kind, "cli");
  }
});

test("a dependency in a sibling package cannot certify the primary package's connection", t => {
  const { repo } = fixture(t, {
    "api/package.json": '{"name":"api"}', "api/main.js": "http.createServer(fn);",
    "api/handler.js": "export const fn = () => {};",
    "jobs/package.json": '{"name":"jobs","dependencies":{"pg":"8.0.0"}}', "jobs/job.js": "export const job = {};",
  });
  const spec = scanRepository(repo, "demo", "", { includeExcerpts: true });
  const row = impacts(blast(spec, "db-pg")).find(n => n.id === "pkg-api");
  assertHop(row);
  assert.equal(row.inferred, true);
  assert.match(row.reason, /jobs\/package.json/);
  assert.equal(row.reference, undefined);
  assert.ok(blast(spec, "db-pg").notVerified.includes("db-pg"));
});

test("contacts apply only to the files they cover, including CI, proxy and child groups", t => {
  const { repo } = fixture(t, {
    "package.json": '{"name":"demo"}', "app.js": "http.createServer(fn);",
    "routes/api.js": "export const api = [];", "routes/v1/list.js": "export const list = [];",
    "nginx.conf": "server {}", ".github/workflows/test.yml": "jobs:\n  test: {}\n",
    "CODEOWNERS": "* @org/all\n/.github/workflows/** @org/ci\n/nginx.conf @ops\n/routes/** @api\n",
  });
  const spec = scanRepository(repo);
  const env = spec.environments.detected;
  const server = env.nodes.find(n => n.childViewId);
  const owners = new Map(impacts(blast(spec, server.id)).map(row => [row.id, row.owner]));
  assert.equal(owners.get("ci-cd"), "@org/ci");
  assert.equal(owners.get("proxy"), "@ops");
  assert.equal(owners.get("client"), "no owner recorded");
  const child = impacts(blast(spec, "server", { view: server.childViewId }));
  assert.equal(child.find(row => row.id === "api-router").owner, "@api");
  assert.equal(child.find(row => row.id === "ext-edge").owner, "no owner recorded");
});

test("strict validation rejects an edge with a fabricated location or a contradictory explanation", t => {
  const { repo, path } = fixture(t, {
    "package.json": '{"name":"demo","dependencies":{"pg":"1"}}', "index.js": "export const x = 1;",
  });
  const spec = scanRepository(repo);
  const check = () => {
    writeFileSync(path, JSON.stringify(spec));
    const validator = fileURLToPath(new URL("../../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs", import.meta.url));
    return spawnSync(process.execPath, [validator, path, "--strict"], { encoding: "utf8" });
  };
  const ok = check();
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  const edge = spec.environments.detected.edges.find(e => e.evidence);
  edge.evidence.file = "unknown.json";
  assert.notEqual(check().status, 0);
  edge.evidence.file = "package.json";
  edge.inferred = true;
  edge.reason = "double claim";
  assert.notEqual(check().status, 0);
});
