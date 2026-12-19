import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const strict = fileURLToPath(new URL("../../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs", import.meta.url));
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8" });
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const gin = 'component("gin") { sources = ["isolate_holder.cc"] public_deps = ["//v8"] }\n';
const v8gn = [
  'if (is_component_build) { v8_component("v8") { public_deps = [":v8_base"] } }',
  'else { group("v8") { public_deps = [":v8_base"] } }',
  'group("v8_base") { public_deps = [":v8_base_without_compiler"] }',
  'v8_source_set("v8_base_without_compiler") { sources = ["src/api/api.cc"] }',
].join("\n");

function commit(dir, files) {
  for (const [name, source] of Object.entries(files)) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  git(dir, "add", ".");
  git(dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  return git(dir, "rev-parse", "HEAD");
}

test("the Chromium trace uses committed blobs, strict exports and existing offline MCP queries", t => {
  const dir = mkdtempSync(join(tmpdir(), "chromium-gn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const chromium = join(dir, "chromium"), v8 = join(dir, "dependency-store");
  for (const repo of [chromium, v8]) {
    mkdirSync(repo);
    git(repo, "init", "-q");
  }
  const goodV8 = commit(v8, { "BUILD.gn": v8gn, "src/api/api.cc": "Isolate* Isolate::Allocate() {\n}\n" });
  const mount = `deps = {"src/v8": "https://chromium.googlesource.com/v8/v8.git@${goodV8}"}\n`;
  const good = commit(chromium, {
    DEPS: mount, "gin/BUILD.gn": gin, "gin/isolate_holder.cc": "  isolate_ = v8::Isolate::Allocate();\n",
  });
  const traceArgs = (c, v) => ["chromium-trace", chromium, "--revision", c, "--v8", v8, "--v8-revision", v];
  writeFileSync(join(chromium, "gin/BUILD.gn"), "# dirty checkout, not committed\n");
  const snapshot = join(dir, "snapshot.json");
  run(...traceArgs(good, goodV8), "--out", snapshot);
  const spec = JSON.parse(readFileSync(snapshot, "utf8"));
  assert.deepEqual(spec.project.repos.map(r => r.head), [good, goodV8]);
  const query = (view, from, to) => JSON.parse(run("path", "--spec", snapshot, "--view", view, "--from", from, "--to", to));
  const path = query("gn", "gin", "definition");
  assert.equal(path.hopCount, 4);
  assert.equal(path.edges[0].evidence.mount.evidence.blob, git(chromium, "rev-parse", good + ":DEPS"));
  assert.equal(path.edges[1].evidence.guardStatus, "not-evaluated");
  assert.equal(path.edges[1].evidence.alternatives.length, 1);
  assert.deepEqual([path.edges[1].evidence, ...path.edges[1].evidence.alternatives]
    .map(e => e.gn.property), ["public_deps", "public_deps"]);
  assert.equal(path.edges[3].evidence.gn.targetKind, "v8_source_set");
  const call = query("source-call", "caller", "definition");
  assert.equal(call.edges[0].evidence.blob, git(chromium, "rev-parse", good + ":gin/isolate_holder.cc"));
  assert.equal(call.edges[0].evidence.definition.blob, git(v8, "rev-parse", goodV8 + ":src/api/api.cc"));
  assert.equal(query("source-call", "definition", "caller").reason, "disconnected");
  assert.equal(query("source-call", "gin", "definition").reason, "outside-view");

  const request = { jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "infra_path", arguments: { from: "caller", to: "definition", view: "source-call" } } };
  const rpc = JSON.parse(execFileSync(process.execPath, [cli, "mcp", "--spec", snapshot], {
    encoding: "utf8", input: JSON.stringify(request) + "\n", env: { ...process.env, PATH: "" },
  }));
  assert.deepEqual(JSON.parse(rpc.result.content[0].text), call);

  // A host's general inventory may contain multiple versions and differently
  // named checkouts. Resolve the pinned commit, not the current working tree.
  git(v8, "remote", "add", "origin", "https://github.com/v8/v8.git");
  const movedHead = commit(v8, { "src/api/api.cc": "// not the pin\n" });
  const inventory = join(dir, "inventory.json");
  const selected = { repo: "v8/v8", checkout: "dependency-store", revision: goodV8 };
  const writeInventory = repositories => writeFileSync(inventory, JSON.stringify({ version: 1, repositories }));
  const byInventory = ["chromium-trace", chromium, "--revision", good, "--inventory", inventory];
  const symbol = ["--symbol", "v8::Isolate::Allocate"];
  writeInventory([{ ...selected, revision: movedHead }, selected]);
  writeFileSync(join(chromium, "DEPS"), "deps = {} # dirty, must not read\n");
  const auto = JSON.parse(run(...byInventory, ...symbol));
  assert.equal(auto.evidence.chromium.resolution, "committed-deps-and-authorized-inventory");
  assert.equal(auto.evidence.chromium.pin.sourceCommit, goodV8);
  assert.equal(auto.project.repos[1].head, goodV8);
  assert.deepEqual(auto.environments, spec.environments);
  assert.deepEqual(auto.views, spec.views);
  writeFileSync(snapshot, JSON.stringify(auto));
  assert.deepEqual(query("source-call", "caller", "definition"), call);
  const automaticRpc = JSON.parse(execFileSync(process.execPath, [cli, "mcp", "--read-only", "--spec", snapshot], {
    encoding: "utf8", input: JSON.stringify(request) + "\n", env: { ...process.env, PATH: "" },
  }));
  assert.deepEqual(JSON.parse(automaticRpc.result.content[0].text), call);

  function decline(rows, reason, words = symbol) {
    writeInventory(rows);
    const out = join(dir, "declined.json");
    const result = spawnSync(process.execPath, [cli, ...byInventory, ...words, "--out", out], { encoding: "utf8" });
    assert.equal(result.status, 2, result.stderr);
    const answer = JSON.parse(result.stdout);
    assert.equal(answer.status, "unknown");
    assert.equal(answer.reason, reason);
    assert.equal(answer.environments, undefined);
    if (reason !== "unsupported-v8-symbol") assert.equal(answer.pin.sourceCommit, goodV8);
    assert.throws(() => readFileSync(out), { code: "ENOENT" });
  }
  decline([{ ...selected, repo: "other/project" }], "v8-repository-not-in-inventory");
  decline([{ ...selected, revision: movedHead }], "v8-pin-not-in-inventory");
  decline([selected, { ...selected, checkout: "alternate" }], "ambiguous-v8-inventory-pin");
  decline([{ ...selected, checkout: "chromium" }], "v8-inventory-checkout-does-not-contain-pin");
  decline([selected], "unsupported-v8-symbol", ["--symbol", "v8::Isolate::Dispose"]);
  git(v8, "remote", "set-url", "origin", "https://github.com/unrelated/v8.git");
  decline([selected], "v8-inventory-origin-mismatch");

  const validated = execFileSync(process.execPath, [strict, snapshot, "--strict"], { encoding: "utf8" });
  assert.match(validated, /Validation PASSED/);
  const html = join(dir, "snapshot.html");
  run("build-ui", "--spec", snapshot, "--out", html);
  assert.match(readFileSync(html, "utf8"), /Immutable source citations/);

  const unknown = (c, v, reason) => {
    const result = spawnSync(process.execPath, [cli, ...traceArgs(c, v), "--out", join(dir, "never.json")], { encoding: "utf8" });
    assert.equal(result.status, 2, result.stderr);
    const answer = JSON.parse(result.stdout);
    assert.equal(answer.status, "unknown");
    assert.equal(answer.environments, undefined);
    assert.match(answer.reason, reason);
  };
  unknown(good, "0".repeat(40), /v8-revision-does-not-match-deps/);
  const cases = [
    [{ DEPS: "deps = {}" }, /mount-not-in-literal-deps/],
    [{ DEPS: mount, "gin/BUILD.gn": gin.replace('"//v8"', '"//v8:unrelated"') }, /missing-or-ambiguous-direct-gn-item/],
    [{ "gin/BUILD.gn": gin.replace('public_deps = ["//v8"]', 'if (is_linux) { public_deps = ["//v8"] }') }, /conditional-or-unsupported-gn-item/],
    [{ "gin/BUILD.gn": gin, "gin/isolate_holder.cc": "/*\nisolate_ = v8::Isolate::Allocate();\n*/\n" }, /missing-or-ambiguous-cpp-witness/],
  ];
  for (const [files, reason] of cases) unknown(commit(chromium, files), goodV8, reason);
  git(chromium, "rm", "-q", "gin/isolate_holder.cc");
  git(chromium, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "missing");
  unknown(git(chromium, "rev-parse", "HEAD"), goodV8, /missing-or-nonregular-blob/);
});

test("newer V8 GN witnesses keep private deps and cluster kind without guessing", t => {
  const dir = mkdtempSync(join(tmpdir(), "chromium-gn-v2-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const chromium = join(dir, "chromium"), v8 = join(dir, "v8");
  for (const repo of [chromium, v8]) {
    mkdirSync(repo);
    git(repo, "init", "-q");
  }
  git(v8, "remote", "add", "origin", "https://github.com/v8/v8.git");
  const declaration = 'deps = [":v8_base"]';
  const newGn = v8gn.replaceAll('public_deps = [":v8_base"]', declaration)
    .replace("v8_source_set(", "v8_cluster_source_set(");
  const sources = { "src/api/api.cc": "Isolate* Isolate::Allocate() {\n}\n" };
  const inventory = join(dir, "inventory.json");
  function trace(code) {
    const revision = commit(v8, { "BUILD.gn": code, ...sources });
    const c = commit(chromium, {
      DEPS: `deps = {"src/v8": "https://chromium.googlesource.com/v8/v8.git@${revision}"}\n`,
      "gin/BUILD.gn": gin, "gin/isolate_holder.cc": "  isolate_ = v8::Isolate::Allocate();\n",
    });
    writeFileSync(inventory, JSON.stringify({version: 1, repositories: [{repo:"v8/v8",checkout:v8,revision}]}));
    const saved = join(dir, revision + ".json");
    const r = spawnSync(process.execPath, [cli, "chromium-trace", chromium, "--revision", c,
      "--inventory", inventory, "--symbol", "v8::Isolate::Allocate", "--out", saved], {encoding:"utf8"});
    return { ...r, saved, revision };
  }
  const positive = trace(newGn);
  assert.equal(positive.status, 0, positive.stdout + positive.stderr);
  assert.match(execFileSync(process.execPath, [strict, positive.saved, "--strict"], {encoding:"utf8"}), /Validation PASSED/);
  const args = { from: "gin", to: "definition", view: "gn" };
  const gn = JSON.parse(run("path", "--spec", positive.saved, "--view", args.view, "--from", args.from, "--to", args.to));
  assert.equal(gn.hopCount, 4);
  const first = gn.edges[1].evidence;
  assert.deepEqual([first, ...first.alternatives].map(e => [e.gn.targetKind, e.gn.property, e.line]),
    [["v8_component","deps",1],["group","deps",2]]);
  assert.equal(first.guardStatus, "not-evaluated");
  assert.equal(gn.edges[3].evidence.gn.targetKind, "v8_cluster_source_set");
  assert.equal(gn.edges[3].evidence.gn.property, "sources");
  const rpc = JSON.parse(execFileSync(process.execPath, [cli, "mcp", "--read-only", "--spec", positive.saved],
    { encoding: "utf8", input: JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",
      params:{name:"infra_path",arguments:args}}) + "\n", env: {...process.env,PATH:""} }));
  assert.deepEqual(JSON.parse(rpc.result.content[0].text), gn);

  const negatives = [
    [newGn.replace(declaration, declaration + ' public_deps = [":v8_base"]'), /missing-or-ambiguous-direct-gn-item/],
    [newGn.replace(declaration, 'if (is_linux) { ' + declaration + ' }'), /conditional-or-unsupported/],
    [newGn.replace(declaration, declaration + ' if (is_linux) { deps += [":v8_base"] }'), /missing-or-ambiguous-direct-gn-item/],
    [newGn.replace(declaration, declaration + ' + fallback'), /conditional-or-unsupported/],
    [newGn.replace(declaration, declaration + ' deps = generated'), /missing-or-ambiguous-direct-gn-item/],
    [newGn + '\nv8_source_set("v8_base_without_compiler") { sources = ["src/api/api.cc"] }', /missing-or-ambiguous-gn-target/],
    [newGn.replace('group("v8_base")', 'v8_cluster_source_set("v8_base")'), /unsupported-gn-target/],
  ];
  for (const [code, reason] of negatives) {
    const r = trace(code);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    const answer = JSON.parse(r.stdout);
    assert.equal(answer.status, "unknown");
    assert.match(answer.reason, reason);
    assert.throws(() => readFileSync(r.saved), {code:"ENOENT"});
  }
});
