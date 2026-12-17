import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dispatchTool, getToolDefinitions } from "../src/engine.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const verify = fileURLToPath(new URL("../../scripts/verify-snapshot.mjs", import.meta.url));
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", stdio: "pipe" });
const read = path => JSON.parse(readFileSync(path, "utf8"));
const denied = { error: "requires a repository", code: "snapshot-read-only" };

function fixture(t, ...flags) {
  const base = mkdtempSync(join(tmpdir(), "lens-offline-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, "source"), dir = join(base, "receiver");
  mkdirSync(dir);
  mkdirSync(repo);
  const path = join(dir, "snapshot.json");
  writeFileSync(join(repo, "package.json"), '{"name":"demo","dependencies":{"pg":"1"}}');
  writeFileSync(join(repo, "app.js"), 'require("express")().listen(80)');
  writeFileSync(join(repo, "demo.c"), "void demo(char *d, char *s, size_t n) { memcpy(d, s, n); }");
  run("scan", repo, "--name", "demo", "--out", path, "--state", join(base, "history"), ...flags);
  rmSync(repo, { recursive: true });
  return { dir, path, spec: read(path), base };
}

function rpc(dir, path, requests, flags = []) {
  const input = requests.map((request, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, ...request })).join("\n") + "\n";
  // Allow Node to load the CLI package, the test guard and just one data
  // file. Deny writes, subprocesses and access to the checkout and state.
  const guard = join(dirname(dir), "offline.cjs");
  writeFileSync(guard, `
    const fail = () => { console.error(new Error("Forbidden operation")); process.exit(91); };
    for (const [mod, keys] of [
      ["net", ["connect", "createConnection"]], ["tls", ["connect"]],
      ["http", ["request", "get"]], ["https", ["request", "get"]],
      ["dns", ["lookup", "resolve"]], ["dgram", ["createSocket"]],
      ["child_process", ["execFileSync", "spawnSync", "exec", "spawn"]],
      ["fs", ["writeFileSync", "mkdirSync", "readdirSync", "existsSync"]],
    ]) for (const key of keys) require("node:" + mod)[key] = fail;
    require("node:net").Socket.prototype.connect = fail;
    global.fetch = fail;
    require("node:module").syncBuiltinESMExports();
  `);
  const result = spawnSync(process.execPath, [
    process.allowedNodeEnvironmentFlags.has("--permission") ? "--permission" : "--experimental-permission",
    "--allow-fs-read=" + dirname(dirname(cli)), "--allow-fs-read=" + path,
    "--allow-fs-read=" + guard, "--require", guard, cli, "mcp", "--spec", path, ...flags,
  ], { input, cwd: dir, env: { PATH: "" }, encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(dir), ["snapshot.json"]);
  return result.stdout.trim().split("\n").map((line, i) => {
    const msg = JSON.parse(line);
    assert.equal(msg.id, i + 1);
    assert.ok(msg.result, JSON.stringify(msg.error));
    return msg.result;
  });
}

const call = (name, args) => ({ method: "tools/call", params: { name, arguments: args } });
const value = result => JSON.parse(result.content[0].text);

test("scan --out includes portable metadata even when a private history graph is also saved", t => {
  const { spec, base } = fixture(t, "--save");
  assert.equal(spec.readOnly, true);
  assert.ok(Object.hasOwn(spec.scanMeta, "commitSha"));
  assert.ok(spec.scanMeta.scannedAt && spec.scanMeta.toolVersion && spec.scanMeta.config.coverage);
  assert.ok(!JSON.stringify(spec).includes(base));
  assert.equal(getToolDefinitions(spec).length, 19);
  for (const name of ["infra_scan_repo", "infra_changes"]) assert.deepEqual(dispatchTool(spec, name), denied);
});

test("offline stdio answers from a snapshot and refuses file and history tools before dispatch", t => {
  const { dir, path, spec } = fixture(t, "--include-excerpts");
  const site = spec.findings.find(f => f.evidence.kind === "present");
  const [init, list, why, impact, scan, history, resources, summary] = rpc(dir, path, [
    { method: "initialize" }, { method: "tools/list" },
    call("infra_why_finding", { findingId: site.id }), call("infra_blast_radius", { nodeId: spec.defaultNode }),
    call("infra_scan_repo", { repoPath: ".", readOnly: false }),
    call("infra_changes", { currentPath: path, previousPath: path, stateDir: ".." }),
    { method: "resources/list" }, { method: "resources/read", params: { uri: "infra://demo/summary.md" } },
  ]);
  assert.equal(init.capabilities.experimental["infra-lens"].readOnly, true);
  assert.equal(list.tools.length, 19);
  assert.ok(list.tools.every(x => !["infra_scan_repo", "infra_changes"].includes(x.name)));
  assert.equal(value(why).excerpt, site.excerpt);
  assert.equal(value(impact).found, true);
  assert.ok(resources.resources.length && summary.contents[0].text.includes("demo"));
  for (const result of [scan, history]) {
    assert.equal(result.isError, true);
    assert.deepEqual(value(result), denied);
  }
});

test("a legacy or edited file cannot enable repository access by changing the marker", t => {
  const { dir, path, spec } = fixture(t);
  spec.readOnly = false;
  spec.changesSincePrevious = { stale: true };
  writeFileSync(path, JSON.stringify(spec));
  for (const flags of [[], ["--read-only"]]) {
    const blocked = rpc(dir, path, [call("infra_scan_repo", {}), call("infra_changes", {})], flags);
    for (const result of blocked) assert.deepEqual(value(result), denied);
  }
  assert.throws(() => run("mcp", "--spec", path, "--read-only", "--allow-repository"), /cannot combine/i);
});

test("portable verification checks quotes, rules, scoped absences, relative paths and edge provenance", t => {
  const { path, spec } = fixture(t, "--include-excerpts");
  const check = s => {
    writeFileSync(path, JSON.stringify(s));
    return spawnSync(process.execPath, [verify, path], { encoding: "utf8" });
  };
  assert.equal(check(spec).status, 0);
  for (const edit of [
    s => delete s.readOnly, s => delete s.scanMeta.config.coverage,
    s => delete s.scanMeta, s => delete s.scanMeta.toolVersion, s => delete s.scanMeta.commitSha,
    s => delete s.findings.find(f => f.excerpt).excerpt,
    s => delete s.findings[0].rule,
    s => delete s.findings.find(f => f.evidence.kind === "absent").evidence.scope,
    s => { s.scanMeta.inventory["../outside.c"] = { lines: 1 }; },
    s => { s.scanMeta.repoPath = "/private/checkout"; },
    s => { s.project.repos[0].location = "C:\\work\\project"; },
    s => { s.environments.detected.nodes[0].files = ["../secret"]; },
    s => { const e = s.environments.detected.edges[0]; delete e.evidence; delete e.inferred; },
    s => { s.views.bad = { edges: [{ from: "x", to: "y", inferred: true }] }; },
  ]) {
    const changed = structuredClone(spec);
    edit(changed);
    const failure = check(changed);
    assert.equal(failure.status, 1, edit.toString());
    assert.ok(failure.stderr.trim());
  }
  const plain = fixture(t);
  assert.notEqual(check(plain.spec).status, 0);
  execFileSync(process.execPath, [verify, plain.path, "--evidence-only"]);
  plain.spec.findings[0].excerpt = "unexpected source text";
  writeFileSync(plain.path, JSON.stringify(plain.spec));
  assert.equal(spawnSync(process.execPath, [verify, plain.path, "--evidence-only"]).status, 1);
});

test("every advertised snapshot query can run in the restricted receiver process", t => {
  const { path, dir, spec } = fixture(t, "--include-excerpts");
  const names = getToolDefinitions(spec).map(t => t.name);
  const { from, to } = spec.environments.detected.edges[0];
  const args = {
    infra_why_finding: { findingId: spec.findings[0].id },
    infra_search: { query: "demo" },
    infra_blast_radius: { nodeId: from },
    infra_path: { from, to },
    infra_diff: { fromEnv: "detected", toEnv: "detected" },
    infra_export_mermaid: { env: "detected" },
  };
  const results = rpc(dir, path, names.map(name => call(name, args[name] || {})), ["--read-only"]);
  assert.equal(results.length, 19);
  results.forEach((result, i) => assert.ok(!result.isError, names[i] + " " + result.content[0].text.slice(0, 100)));
  const mount = join(dirname(dir), "mount");
  run("materialize", "--spec", path, "--out", mount);
  assert.deepEqual(read(join(mount, "index.json")).tools.map(t => t.name), names);
});
