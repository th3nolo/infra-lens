import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { repos, verifySources } from "./browser-sources.mjs";
import { offline } from "./sources.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/check-browsers.mjs INPUT_DIRECTORY");
const input = resolve(process.argv[2]);
const root = fileURLToPath(new URL("../..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "infra-lens-browser-golden-"));
const cli = join(root, "infra-lens/bin/infra-lens.mjs");
const validator = join(root, ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs");
const opts = {env: offline, timeout: 120_000, encoding: "utf8", maxBuffer: 32 * 1024 * 1024};
const run = (...args) => execFileSync(process.execPath, [cli, ...args], opts);
const json = file => JSON.parse(readFileSync(file, "utf8"));
const path = (spec, view, from, to) => JSON.parse(run("path", "--spec", spec, "--view", view, "--from", from, "--to", to));
function archivedPath(spec, view, from, to, observed) {
  const input = JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "infra_path", arguments: {view, from, to},
  }}) + "\n";
  const response = JSON.parse(execFileSync(process.execPath, [cli, "mcp", "--read-only", "--spec", spec], {...opts, input}));
  assert.equal(response.id, 1);
  assert.ok(response.result && !response.result.isError, JSON.stringify(response));
  assert.deepEqual(JSON.parse(response.result.content[0].text), observed);
}

function chromium() {
  const [chrome, v8] = repos;
  const trace = ["chromium-trace", join(input, chrome.folder), "--v8", join(input, v8.folder), "--revision", chrome.revision];
  const spec = join(dir, "chromium.json");
  run(...trace, "--v8-revision", v8.revision, "--out", spec);
  assert.deepEqual(json(spec).project.repos.map(repo => repo.head), [chrome.revision, v8.revision]);
  const inventory = join(dir, "inventory.json");
  const auto = join(dir, "chromium-auto.json");
  writeFileSync(inventory, JSON.stringify({ version: 1, repositories: repos.map(r => ({
    repo: r.repo, checkout: join(input, r.folder), revision: r.revision,
  })) }));
  run("chromium-trace", join(input, chrome.folder), "--revision", chrome.revision,
    "--inventory", inventory, "--symbol", "v8::Isolate::Allocate", "--out", auto);
  const automatic = json(auto);
  assert.equal(automatic.evidence.chromium.resolution, "committed-deps-and-authorized-inventory");
  assert.deepEqual(automatic.project.repos, json(spec).project.repos);
  assert.deepEqual(automatic.environments, json(spec).environments);
  assert.deepEqual(automatic.views, json(spec).views);

  const gn = path(spec, "gn", "gin", "definition");
  assert.equal(gn.hopCount, 4);
  assert.equal(gn.edges[0].evidence.mount.evidence.blob, chrome.blobs.DEPS);
  assert.equal(gn.edges[1].evidence.guardStatus, "not-evaluated");
  assert.deepEqual(path(auto, "gn", "gin", "definition"), gn);
  archivedPath(auto, "gn", "gin", "definition", gn);
  const p = path(spec, "source-call", "caller", "definition");
  assert.ok(p.found && p.hopCount === 1);
  const e = p.edges[0].evidence;
  assert.equal(e.line, 115);
  assert.equal(e.blob, chrome.blobs["gin/isolate_holder.cc"]);
  assert.equal(e.definition.line, 9990);
  assert.equal(e.definition.blob, v8.blobs["src/api/api.cc"]);
  assert.deepEqual(path(auto, "source-call", "caller", "definition"), p);
  archivedPath(auto, "source-call", "caller", "definition", p);
  assert.equal(path(spec, "source-call", "definition", "caller").found, false);
  assert.equal(path(spec, "source-call", "gin", "definition").reason, "outside-view");
  const wrongSpec = join(dir, "wrong-pin.json");
  const wrong = spawnSync(process.execPath, [cli, ...trace, "--v8-revision", "0".repeat(40), "--out", wrongSpec], opts);
  assert.equal(wrong.status, 2, wrong.stderr);
  const rejected = JSON.parse(wrong.stdout);
  assert.equal(rejected.status, "unknown");
  assert.match(rejected.reason, /v8-revision-does-not-match-deps/);
  assert.equal(existsSync(wrongSpec), false);
  for (const snapshot of [spec, auto]) execFileSync(process.execPath, [validator, snapshot, "--strict"], opts);
  console.log("Chromium/V8: pin discovered from DEPS; directed CLI/read-only MCP witness; wrong pin rejected");
}

function firefox() {
  const [, , ff] = repos;
  const spec = join(dir, "firefox.json");
  run("scan", join(input, ff.folder), "--mode", "firefox-build", "--revision", ff.revision, "--out", spec);
  const { evidence, environments } = json(spec);
  const witness = evidence.firefoxBuild.sourceWitness;
  assert.equal(witness.status, "source-witness");
  assert.equal(witness.activation, "unknown");
  assert.equal(witness.revision, ff.revision);
  assert.equal(evidence.firefoxBuild.mozWebrtcVendoring.base, "af168e84bf");
  for (const site of Object.values(witness.sites)) assert.equal(site.blob, ff.blobs[site.file]);
  const view = "webrtc-source";
  const [caller, callee] = environments[view].nodes;
  assert.equal(caller.badge, "Firefox-owned");
  assert.equal(callee.badge, "Mozilla vendor tree");
  const p = path(spec, view, caller.id, callee.id);
  assert.ok(p.found && p.hopCount === 1);
  const [edge] = p.edges;
  assert.equal(edge.reference.line, 34);
  assert.equal(edge.sourceWitness.definition.line, 445);
  assert.equal(edge.sourceWitness.declaration.line, 74);
  assert.equal(edge.sourceWitness.guard, "MOZ_WEBRTC_SIGNALING");
  assert.deepEqual(edge.sourceWitness.callerBuild.map(site => site.line), [80, 85, 30]);
  assert.deepEqual(edge.sourceWitness.calleeBuild.map(site => site.line), [80, 89, 159, 39]);
  assert.equal(path(spec, view, callee.id, caller.id).found, false);
  archivedPath(spec, view, caller.id, callee.id, p);
  const id = file => environments.build.nodes.find(node => node.files[0] === file).id;
  assert.equal(path(spec, "build", id("dom/media/webrtc/moz.build"), id("third_party/libwebrtc/moz.build")).found, false,
    "A guarded header-search directory must not become a build traversal");
  execFileSync(process.execPath, [validator, spec, "--strict"], opts);
  console.log("Firefox/libwebrtc: guarded source witness; vendor base not an immutable revision; no header-only path");
}

try {
  for (const repo of repos) verifySources(join(input, repo.folder), repo);
  chromium();
  firefox();
} finally {
  rmSync(dir, {recursive: true, force: true});
}
