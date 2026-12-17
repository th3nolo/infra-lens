import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchTool, saveScanGraph, TOOL_DEFINITIONS } from "../src/engine.mjs";
import { scanRepository } from "../src/scanner.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version;
const method = "infra_why_finding";
const why = (spec, findingId) => dispatchTool(spec, method, { findingId });
const read = file => JSON.parse(readFileSync(file, "utf8"));
const source = [
  "// outside the window", "void demo(void) {  ", "\tmemcpy(a, b, len); memcpy(c, d, size);  ", "}", "// outside again",
].join("\r\n");

function fixture(t, files = { "demo.c": source }) {
  const dir = mkdtempSync(join(tmpdir(), "infra-why-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    writeFileSync(join(repo, name), text);
  }
  return { dir, repo, path: join(dir, "snapshot.json") };
}

function run(...args) {
  return execFileSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}

function commit(repo) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  const git = (...args) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], {
    cwd: repo, encoding: "utf8", env: { ...env, GIT_CONFIG_GLOBAL: join(dirname(repo), "test.gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
  git("init", "-q");
  git("add", "--", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture");
  return git("rev-parse", "HEAD");
}

test("scan captures versioned rules and provenance without copying source by default", t => {
  const { repo, path } = fixture(t);
  run("scan", repo, "--kind", "library", "--out", path);
  const spec = read(path), { scanMeta, findings } = spec;
  assert.equal(scanMeta.toolVersion, version);
  assert.equal(scanMeta.commitSha, null);
  assert.ok(Number.isFinite(Date.parse(scanMeta.scannedAt)));
  assert.equal(scanMeta.config.kindOverride, "library");
  assert.equal(scanMeta.config.includeExcerpts, false);
  assert.deepEqual(scanMeta.config.coverage, { total: 1, analyzed: 1, skipped: 0 });
  assert.deepEqual(scanMeta.config.appliedRules, spec.project.appliedRules);
  assert.deepEqual(scanMeta.config.limits.capsApplied, spec.project.coverage.capsApplied);
  assert.equal("repoPath" in scanMeta, false);
  assert.equal(findings.length, 2);
  for (const f of findings) {
    assert.equal(f.rule.id, "native-calls:memcpy");
    assert.ok(f.rule.version);
    assert.equal("excerpt" in f, false);
    const a = why(spec, f.id);
    assert.equal(a.rule.id, f.rule.id);
    assert.equal(a.excerpt, null);
    assert.match(a.excerptStatus, /no excerpt in this snapshot/i);
  }
  assert.ok(!JSON.stringify(spec).includes("memcpy(a, b, len)"));
  assert.equal(dispatchTool({}, "infra_scan_repo", { repoPath: repo, includeExcerpts: "false" }).findings[0].excerpt, undefined);
});

test("present evidence quotes original UTF-8 lines including spacing and CRLF with one adjacent line on either side", t => {
  const { repo } = fixture(t);
  const sha = commit(repo);
  const spec = dispatchTool({}, "infra_scan_repo", { repoPath: repo, includeExcerpts: true });
  const [first, second] = spec.findings;
  assert.equal(spec.scanMeta.commitSha, sha);
  assert.equal(first.excerpt, source.split("\r\n").slice(1, 4).join("\r\n"));
  assert.equal(first.excerptStartLine, 2);
  assert.equal(first.excerpt, second.excerpt);
  for (const f of spec.findings) {
    const a = why(spec, f.id);
    assert.equal(a.findingId, f.id);
    assert.equal(a.location, "demo.c:3:" + f.evidence.column);
    assert.equal(a.evidence.column, f.evidence.column);
    assert.equal(a.excerpt, f.excerpt);
    assert.ok(a.excerpt.length && f.excerpt.indexOf(a.excerpt) >= 0 && source.indexOf(a.excerpt) >= 0);
    assert.equal(a.scanMeta.commitSha, sha);
    assert.equal(a.scanMeta.toolVersion, version);
    assert.equal(a.scanMeta.scannedAt, spec.scanMeta.scannedAt);
    assert.equal(a.rule.version, f.rule.version);
    assert.match(a.rule.threshold, /length|size/i);
    assert.equal(a.severity.level, "medium");
    assert.match(a.severity.rule, /medium/i);
    assert.match(a.limitations.join(" "), /reachability/i);
  }
  assert.notEqual(why(spec, first.id).location, why(spec, second.id).location);
});

test("absent findings keep only their real anchor and recorded search scope", t => {
  const { repo } = fixture(t, { "app.js": "export function demo() {}\n", "package.json": '{"name":"service"}' });
  const spec = scanRepository(repo, "service", null, { kind: "service", includeExcerpts: true });
  const absent = spec.findings.filter(f => f.evidence.kind === "absent");
  assert.ok(absent.length);
  for (const f of absent) {
    const a = why(spec, f.id);
    assert.equal(a.evidence.kind, "absent");
    assert.equal(a.location, f.evidence.file);
    assert.deepEqual(a.evidence.scope, f.evidence.scope);
    assert.ok(a.rule.threshold);
    assert.ok(a.severity.rule);
    assert.equal("line" in a.evidence || "column" in a.evidence, false);
    assert.equal(a.excerpt, null);
    assert.match(a.limitations.join(" "), /scope|searched/i);
  }
});

test("older and authored reports never invent missing quotes, rule metadata or revisions", () => {
  const legacy = { findings: [
    { id: "F1", sev: "low", file: "manual reference", title: "A title" },
    { id: "F2", file: "demo.c:2", evidence: { kind: "present", file: "demo.c", line: 2, detail: "not a quote" } },
  ] };
  for (const f of legacy.findings) {
    const a = why(legacy, f.id);
    assert.equal(a.location, f.file);
    assert.equal(a.excerpt, null);
    assert.match(a.excerptStatus, /no excerpt in this snapshot/i);
    assert.equal(a.rule, null);
    assert.equal(a.severity.rule, null);
    assert.equal(a.scanMeta.commitSha, null);
    assert.equal(a.scanMeta.scannedAt, null);
    assert.equal(a.scanMeta.toolVersion, null);
  }
  for (const id of [undefined, "", "  ", 4, {}, ["F1"]]) assert.throws(() => why(legacy, id), /findingId/);
  assert.throws(() => why(legacy, "missing"), /not found/i);
  assert.throws(() => why({ findings: [...legacy.findings, legacy.findings[0]] }, "F1"), /ambiguous|duplicate/i);
  assert.throws(() => dispatchTool(legacy, method, { findingId: "F1", repoPath: "/other" }), /findingId/);
});

test("saved graphs preserve scan-time provenance and never rebind edited source to HEAD", t => {
  const { dir, repo } = fixture(t);
  const sha = commit(repo);
  const spec = scanRepository(repo, "demo", null, { includeExcerpts: true });
  writeFileSync(join(repo, "demo.c"), source.replace("len", "edited"));
  const changed = scanRepository(repo, "demo", null, { includeExcerpts: true });
  assert.equal(changed.scanMeta.commitSha, null);
  assert.match(why(changed, "S1").excerpt, /edited/);
  const saved = saveScanGraph(spec, repo, { stateDir: join(dir, "state") });
  const a = why(read(saved.graphPath), "S1");
  assert.equal(a.scanMeta.commitSha, sha);
  assert.equal(a.scanMeta.scannedAt, spec.scanMeta.scannedAt);
  assert.equal(a.scanMeta.toolVersion, version);
  assert.ok(!("repoPath" in a.scanMeta));
  assert.match(a.excerpt, /len/);
  assert.doesNotMatch(a.excerpt, /edited/);
});


test("why is discoverable and portable across CLI, MCP stdio and materialized tools after losing the checkout", async t => {
  const { dir, repo, path } = fixture(t);
  const definition = TOOL_DEFINITIONS.find(x => x.name === method);
  assert.deepEqual(definition.inputSchema.required, ["findingId"]);
  assert.equal(definition.inputSchema.additionalProperties, false);
  assert.deepEqual(JSON.parse(run("tools")).find(x => x.name === method), definition);
  const sha = commit(repo);
  run("scan", repo, "--include-excerpts", "--save", "--state", join(dir, "state"), "--out", path);
  const spec = read(path);
  rmSync(repo, { recursive: true });
  const expected = why(spec, "S1");
  assert.equal(expected.scanMeta.commitSha, sha);
  assert.equal(expected.excerpt, spec.findings[0].excerpt);
  for (const args of [["S1"], ["--findingId", "S1"], ["--input-json", '{"findingId":"S1"}']]) {
    assert.deepEqual(JSON.parse(run("why", ...args, "--spec", path)), expected);
  }
  const missing = spawnSync(process.execPath, [cli, "why", "S999", "--spec", path], { encoding: "utf8" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /not found/i);
  const out = join(dir, "mounted");
  run("materialize", "--spec", path, "--out", out);
  const tool = read(join(out, "index.json")).tools.find(x => x.name === method);
  assert.deepEqual(tool.inputSchema, definition.inputSchema);
  for (const file of [tool.sh, tool.ps1]) assert.match(readFileSync(join(out, file), "utf8"), / why --spec /);
  if (process.platform !== "win32") {
    const result = execFileSync("bash", [join(out, tool.sh), "--findingId", "S1"], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(result), expected);
  }

  const child = spawn(process.execPath, [cli, "mcp", "--spec", path], {
    cwd: dir, env: { ...process.env, PATH: "" }, stdio: ["pipe", "pipe", "pipe"], timeout: 20000,
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function call(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id: ++id }) + "\n");
    const msg = JSON.parse((await lines.next()).value);
    assert.equal(msg.id, id);
    return msg.result;
  }
  await call("initialize");
  assert.deepEqual((await call("tools/list")).tools.find(x => x.name === method), definition);
  const ask = findingId => call("tools/call", { name: method, arguments: { findingId } });
  assert.deepEqual(JSON.parse((await ask("S1")).content[0].text), expected);
  assert.equal((await ask("S999")).isError, true);
  assert.equal((await ask(null)).isError, true);
  // A long-lived client must never receive an excerpt from a previous snapshot.
  writeFileSync(path, JSON.stringify({ findings: [{ id: "S1", file: "other" }] }));
  assert.equal(JSON.parse((await ask("S1")).content[0].text).excerpt, null);
  writeFileSync(path, "{");
  assert.equal((await ask("S1")).isError, true);
  writeFileSync(path, JSON.stringify(spec));
  assert.deepEqual(JSON.parse((await ask("S1")).content[0].text), expected);
  const impact = () => call("tools/call", { name: "infra_blast_radius", arguments: { nodeId: "a" } });
  const edge = { from: "a", to: "b", evidence: { file: "app", line: 1, kind: "build", excerpt: "first" } };
  const view = { nodes: [{ id: "a" }, { id: "b" }], edges: [edge] };
  writeFileSync(path, JSON.stringify({ environments: { graph: view } }));
  assert.equal(JSON.parse((await impact()).content[0].text).directImpacted[0].evidence.excerpt, "first");
  const route = () => call("tools/call", { name: "infra_path", arguments: { from: "a", to: "b" } });
  assert.equal(JSON.parse((await route()).content[0].text).edges[0].evidence.excerpt, "first");
  rmSync(path);
  assert.equal((await impact()).isError, true);
  assert.equal((await route()).isError, true);
  view.edges = [{ from: "a", to: "b", inferred: true, reason: "Different snapshot" }];
  writeFileSync(path, JSON.stringify({ environments: { graph: view } }));
  const fresh = JSON.parse((await impact()).content[0].text).directImpacted[0];
  assert.equal(fresh.reason, "Different snapshot");
  assert.equal(fresh.evidence, undefined);
  const newEdge = JSON.parse((await route()).content[0].text).edges[0];
  assert.equal(newEdge.reason, "Different snapshot");
  assert.equal(newEdge.evidence, undefined);
  child.stdin.end();
  assert.equal((await closed)[0], 0);
  assert.equal(existsSync(repo), false);
});

test("CI and proxy findings capture the actual matching file, not the generated description", t => {
  const { repo } = fixture(t, {
    "package.json": '{"name":"app"}',
    "Dockerfile": "FROM scratch\n", ".github/workflows/test.yaml": "name: CI\njobs:\n  build: {}\n",
    "nginx.conf": "server {\n  location / {\n    proxy_pass http://demo;\n  }\n}\n",
  });
  const spec = scanRepository(repo, "demo", null, { kind: "service", includeExcerpts: true });
  const present = spec.findings.filter(f => f.evidence.kind === "present");
  assert.equal(present.length, 3);
  for (const f of present) {
    const a = why(spec, f.id), body = readFileSync(join(repo, f.evidence.file), "utf8");
    assert.ok(a.excerpt && body.includes(a.excerpt));
    assert.ok(a.excerpt.includes(body.split("\n")[f.evidence.line - 1]));
    assert.ok(a.rule.id && a.rule.threshold && a.severity.rule);
    assert.ok(a.scanMeta.config.appliedRules.applied.includes(a.rule.id));
  }
});

test("a one-line source stays intact and missing context cannot shift the reported column", t => {
  const line = "void f(void) { /* π */ memcpy(x, y, n); }";
  const { repo } = fixture(t, { "demo.c": line });
  const spec = scanRepository(repo, "demo", null, { includeExcerpts: true });
  const a = why(spec, "S1");
  assert.equal(a.excerpt, line);
  assert.equal(a.excerptStartLine, 1);
  assert.equal(a.evidence.column, line.indexOf("memcpy") + 1);
});

test("quotes never truncate or replace invalid source bytes and fall back to a valid matched line", t => {
  const line = "void f(void) { memcpy(x, y, n); }";
  const tooLong = " ".repeat(8192) + line;
  const { repo } = fixture(t, {
    "context.c": "// " + " ".repeat(8192) + "\n" + line + "\n",
    "encoding.c": Buffer.concat([Buffer.from(line + " // "), Buffer.from([0xff])]),
    "large.c": tooLong,
    "neighbor.c": Buffer.concat([Buffer.from(line + "\n// "), Buffer.from([0xff])]),
  });
  const spec = scanRepository(repo, null, null, { includeExcerpts: true });
  assert.equal(spec.findings.length, 4);
  for (const f of spec.findings) {
    const a = why(spec, f.id);
    if (["context.c", "neighbor.c"].includes(f.evidence.file)) {
      assert.equal(a.excerptStartLine, f.evidence.line);
      assert.equal(a.excerpt, line);
    } else {
      assert.equal(a.excerpt, null);
      assert.match(a.excerptUnavailable, /byte limit|UTF-8/);
    }
  }
});

test("capturing lines is an explicit choice and leaves the graph and scan decisions unchanged", t => {
  const { repo } = fixture(t);
  const normal = JSON.parse(run("scan", repo));
  const optedIn = JSON.parse(run("scan", "--include-excerpts", repo));
  const optedOut = JSON.parse(run("scan", repo, "--include-excerpts=false"));
  assert.ok(optedIn.findings[0].excerpt);
  assert.equal(optedOut.findings[0].excerpt, undefined);
  for (const other of [optedIn, optedOut]) {
    assert.deepEqual(other.project, normal.project);
    assert.deepEqual(other.environments, normal.environments);
    assert.deepEqual(other.findings.map(({ excerpt, excerptStartLine, ...f }) => f), normal.findings);
  }
});

test("no attribution to the checkout when an analyzed input is new or a tracked file is missing", t => {
  const { repo } = fixture(t, { "demo.c": source, "other.c": "// present at commit\n" });
  commit(repo);
  const extra = join(repo, "extra.c");
  writeFileSync(extra, source);
  assert.equal(scanRepository(repo).scanMeta.commitSha, null);
  rmSync(extra);
  rmSync(join(repo, "other.c"));
  assert.equal(scanRepository(repo).scanMeta.commitSha, null);
});

test("answers retain the historical definition and do not silently use another rule version", t => {
  const { repo } = fixture(t);
  const spec = scanRepository(repo);
  const ref = spec.findings[0].rule;
  spec.scanMeta.rules[ref.id].threshold = "archived criterion";
  assert.equal(why(spec, "S1").rule.threshold, "archived criterion");
  spec.scanMeta.rules[ref.id].version++;
  const a = why(spec, "S1");
  assert.equal(a.rule.threshold, null);
  assert.equal(a.severity.rule, null);
  assert.match(a.limitations.join(" "), /no matching rule/i);
});

test("absences suppress conflicting line and excerpt metadata from an authored snapshot", () => {
  const scope = { fileCount: 3, globs: ["*.yml"], pattern: "example" };
  const a = why({ findings: [{
    id: "CUSTOM", evidence: { kind: "absent", file: "anchor", line: 10, column: 20, scope },
    excerpt: "must not be cited", excerptStartLine: 9,
  }] }, "CUSTOM");
  assert.equal(a.excerpt, null);
  assert.equal(a.location, "anchor");
  assert.deepEqual(a.evidence, { kind: "absent", file: "anchor", scope });
  assert.equal(a.excerptStartLine, undefined);
});
