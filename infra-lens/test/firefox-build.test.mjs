import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const reader = fileURLToPath(new URL("../bin/firefox-build.py", import.meta.url));
const python = process.env.PYTHON3 || "python3";
const probe = spawnSync(python, ["-I", "-c", "import sys; sys.exit(sys.version_info < (3, 9))"]);
const skip = probe.status !== 0 && "Optional reader needs Python 3.9+";
const vendor = "third_party/libwebrtc/README.mozilla.last-vendor";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
function fixture(t, source, files = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "fx-build-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  git(cwd, "config", "user.email", "test@example.invalid");
  git(cwd, "config", "user.name", "Firefox Build Test");
  for (const [file, content] of Object.entries({ "moz.build": source, ...files })) {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "fixture");
  const rev = git(cwd, "rev-parse", "HEAD");
  const run = ({ file = "moz.build", revision = rev, target } = {}) =>
    spawnSync(python, ["-I", reader, cwd, "--revision", revision, "--file", file,
      ...(target ? ["--target", target] : [])], { cwd, encoding: "utf8" });
  return { cwd, rev, run };
}

test("committed moz.build and target blobs are read instead of working-tree files", { skip }, t => {
  const { cwd, rev, run } = fixture(t, "include('/webrtc.mozbuild')\n", {
    "webrtc.mozbuild": "# target\n",
    [vendor]: "# base of lastest vendoring\naf168e84bf\n",
  });
  writeFileSync(join(cwd, "moz.build"), "include('impostor.mozbuild')\n");
  const out = run({ target: "webrtc.mozbuild" });
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.revision, rev);
  assert.equal(report.blob, git(cwd, "rev-parse", "HEAD:moz.build"));
  assert.deepEqual(report.declarations, [{
    kind: "include", line: 1, target: "webrtc.mozbuild", context: "top_level", guardLines: [],
    status: "declared", targetBlob: git(cwd, "rev-parse", "HEAD:webrtc.mozbuild"),
  }]);
  assert.equal(report.mozWebrtcVendoring.base, "af168e84bf");
  assert.equal(report.mozWebrtcVendoring.abbreviated, true);
});

test("conditional or dynamic declarations aren't reported as active edges", { skip }, t => {
  const { run } = fixture(t, [
    "# include('commented.mozbuild')",
    '"""include("quoted.mozbuild")"""',
    "if CONFIG['MOZ_WEBRTC']:",
    "    DIRS += ['/webrtc', variable]",
    "    include(CONFIG['TARGET'])",
    "include('../outside.mozbuild')",
  ].join("\n"), { "webrtc/moz.build": "" });
  const out = run({ target: "webrtc/moz.build" });
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.unresolvedExpressions, 3);
  assert.equal(report.declarations.length, 1);
  const [edge] = report.declarations;
  assert.equal(edge.context, "unknown");
  assert.deepEqual(edge.guardLines, [3]);
  assert.equal(edge.kind, "directory");
  assert.equal(edge.line, 4);
});

test("missing target, inconsistent metadata, or invalid commit does not pass", { skip }, t => {
  const { run } = fixture(t, "include('gone.mozbuild')", {
    [vendor]: "# base of lastest vendoring\naf168e84bf\n# base of latest vendoring\n0123456789\n",
  });
  const out = run({ target: "gone.mozbuild" });
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.declarations[0].status, "target_unavailable");
  assert.equal(report.mozWebrtcVendoring.status, "unresolved");
  assert.notEqual(run({ revision: "f".repeat(40) }).status, 0);
  assert.notEqual(run({ file: ".git/moz.build" }).status, 0);
});

test("source code is parsed, never executed", { skip }, t => {
  const { cwd, run } = fixture(t, "open('ran', 'w').write('bad')\nDIRS += ['child']\n");
  const out = run();
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).declarations[0].target, "child/moz.build");
  assert.ok(!existsSync(join(cwd, "ran")));
});

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const validate = fileURLToPath(new URL("../../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs", import.meta.url));
const command = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8" });
function mcp(snapshot, live, name, args) {
  const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n";
  const output = execFileSync(process.execPath, [cli, "mcp", "--spec", snapshot,
    live ? "--allow-repository" : "--read-only"], { encoding: "utf8", input });
  return JSON.parse(output);
}
const markdown = (name, ...args) => command("export-md", "--spec", name, ...args);

test("focused Firefox mode maps pinned declaration chains through CLI, MCP and Studio", { skip }, t => {
  const { cwd, rev } = fixture(t, "# root\n", {
    "dom/media/moz.build": `DIRS += ["webrtc"]
if CONFIG["MOZ_WEBRTC"]:
    LOCAL_INCLUDES += ["/third_party/libwebrtc"]`,
    "dom/media/webrtc/moz.build": `include("third_party_build/webrtc.mozbuild")
open("ran", "w").write("bad")`,
    "dom/media/webrtc/third_party_build/webrtc.mozbuild": "# Firefox project file\n",
    "third_party/libwebrtc/moz.build": '### This moz.build was AUTOMATICALLY GENERATED from a GN config, ###\nDIRS += ["api/adaptation/resource_adaptation_api_gn"]',
    "third_party/libwebrtc/api/adaptation/resource_adaptation_api_gn/moz.build":
      '### This moz.build was AUTOMATICALLY GENERATED from a GN config, ###\nUNIFIED_SOURCES += ["/third_party/libwebrtc/api/adaptation/resource.cc"]',
    "third_party/libwebrtc/api/adaptation/resource.cc": "// vendored\n",
    [vendor]: "# base of latest vendoring\naf168e84bf\n",
  });
  writeFileSync(join(cwd, "dom/media/moz.build"), "# dirty checkout\n");
  const json = join(cwd, "firefox.json");
  command("scan", cwd, "--mode", "firefox-build", "--revision", rev, "--out", json);
  const spec = JSON.parse(readFileSync(json, "utf8"));
  const { nodes, edges } = spec.environments.build;
  assert.equal(edges.length, 4);
  const id = file => nodes.find(node => node.files[0] === file).id;
  const media = id("dom/media/moz.build"), defines = id("dom/media/webrtc/third_party_build/webrtc.mozbuild");
  const library = id("third_party/libwebrtc/moz.build"), resource = id("third_party/libwebrtc/api/adaptation/resource.cc");
  const path = (from, to) => JSON.parse(command("path", "--spec", json, "--from", from, "--to", to));
  const cpp = path(library, resource);
  assert.equal(cpp.hopCount, 2);
  assert.equal(cpp.edges[1].buildResolution, "declared-moz-build");
  assert.equal(cpp.edges[1].pinnedBuild.targetBlob, git(cwd, "rev-parse", rev + ":third_party/libwebrtc/api/adaptation/resource.cc"));
  assert.equal(path(media, defines).hopCount, 2);
  assert.equal(path(defines, media).found, false);
  assert.equal(path(media, library).found, false, "guarded header search is not a traversable dependency");
  assert.equal(spec.evidence.firefoxBuild.declarations.find(row => row.kind === "header-search").context, "unknown");
  assert.equal(spec.evidence.firefoxBuild.mozWebrtcVendoring.base, "af168e84bf");
  assert.equal(nodes.find(n => n.id === library).role, "Generated GN build");
  assert.equal(nodes.find(n => n.id === resource).role, "Vendored source");
  assert.equal(nodes.find(n => n.id === media).role, "Firefox build declaration");
  const live = mcp(json, true, "infra_scan_repo", { repoPath: cwd, mode: "firefox-build", revision: rev });
  assert.deepEqual(JSON.parse(live.result.content[0].text), spec);
  const replay = mcp(json, false, "infra_path", { from: library, to: resource });
  assert.deepEqual(JSON.parse(replay.result.content[0].text), cpp);
  const denied = mcp(json, false, "infra_scan_repo", { repoPath: cwd, mode: "firefox-build", revision: rev });
  assert.ok(denied.result?.isError || denied.error);
  const studio = join(cwd, "studio.html");
  command("build-ui", "--spec", json, "--out", studio, "--no-compress");
  const html = readFileSync(studio, "utf8");
  assert.match(html, /Pinned Firefox build declarations/);
  assert.match(html, /context unknown at dom\/media\/moz.build:3/);
  assert.match(markdown(json), /af168e84bf/);
  execFileSync(process.execPath, [validate, json, "--strict"]);
  assert.ok(!existsSync(join(cwd, "ran")));
});

test("graph mode keeps an unavailable target and a nested conditional outside path traversal", { skip }, t => {
  const { cwd, rev } = fixture(t, "if CONFIG['FEATURE']:\n    include('live.mozbuild')\ninclude('gone.mozbuild')\n", {
    "live.mozbuild": "# present\n",
  });
  const build = (...opts) => JSON.parse(command("scan", cwd, "--mode", "firefox-build",
    "--revision", rev, "--build-file", "moz.build", ...opts));
  const missing = build("--build-target", "gone.mozbuild");
  const nested = build("--build-target", "live.mozbuild");
  assert.equal(missing.evidence.firefoxBuild.declarations[0].status, "target_unavailable");
  assert.equal(nested.evidence.firefoxBuild.declarations[0].context, "unknown");
  assert.equal(missing.environments.build.edges.length, 0);
  assert.equal(nested.environments.build.edges.length, 0);
  assert.throws(() => build("--build-target", "../outside.mozbuild"), /Pass a safe/);
  assert.throws(() => command("scan", cwd, "--mode", "firefox-build"), /full commit ID/);
  assert.equal(JSON.parse(command("scan", cwd)).evidence.firefoxBuild, undefined,
    "an ordinary scan is not changed or silently upgraded");
});

test("header-search entries and lookalike C++ cannot fabricate a reviewed source call", { skip }, t => {
  const { cwd, rev } = fixture(t, "# root\n", {
    "dom/media/webrtc/moz.build": `if CONFIG["MOZ_WEBRTC"]:
    LOCAL_INCLUDES += ["/third_party/libwebrtc"]`,
    "dom/media/webrtc/libwebrtcglue/moz.build": 'UNIFIED_SOURCES += ["WebrtcCallWrapper.cpp"]\n',
    "dom/media/webrtc/libwebrtcglue/WebrtcCallWrapper.cpp": '// webrtc::Call::Create(\n',
    "third_party/libwebrtc/moz.build": "# vendor root\n",
    "third_party/libwebrtc/call/call.cc": "std::unique_ptr<Call> Call::Create(CallConfig config) {return nullptr;}\n",
  });
  const result = JSON.parse(command("scan", cwd, "--mode", "firefox-build", "--revision", rev));
  assert.equal(result.evidence.firefoxBuild.sourceWitness.status, "unknown");
  assert.equal(result.environments["webrtc-source"], undefined);
  assert.equal(Object.values(result.environments).flatMap(view => view.edges).length, 0);
});

const realCheckout = process.env.FIREFOX_PINNED_ROOT;
test("optional exact Firefox witness retains both guarded build trails and excludes header searches from traversal",
  { skip: skip || (!realCheckout && "Set FIREFOX_PINNED_ROOT to a checkout with the reviewed commit and blobs present") }, t => {
    const rev = "2300983ce3db17171ce897da69650fd11543a51a";
    const out = mkdtempSync(join(tmpdir(), "fx-pinned-"));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const json = join(out, "firefox.json");
    command("scan", realCheckout, "--mode", "firefox-build", "--revision", rev, "--out", json);
    const spec = JSON.parse(readFileSync(json, "utf8"));
    const witness = spec.evidence.firefoxBuild.sourceWitness;
    assert.equal(witness.status, "source-witness");
    assert.equal(witness.activation, "unknown");
    const view = "webrtc-source";
    const [caller, callee] = spec.environments[view].nodes;
    assert.equal(caller.badge, "Firefox-owned");
    assert.equal(callee.badge, "Mozilla vendor tree");
    const path = (from, to, v = view) => JSON.parse(command("path", "--spec", json, "--view", v, "--from", from, "--to", to));
    const result = path(caller.id, callee.id);
    const [edge] = result.edges;
    assert.equal(edge.reference.line, 34);
    assert.equal(edge.sourceWitness.definition.line, 445);
    assert.equal(edge.sourceWitness.declaration.line, 74);
    assert.deepEqual(edge.sourceWitness.callerBuild.map(s => s.line), [80, 85, 30]);
    assert.deepEqual(edge.sourceWitness.calleeBuild.map(s => s.line), [80, 89, 159, 39]);
    assert.equal(edge.sourceWitness.guard, "MOZ_WEBRTC_SIGNALING");
    for (const witnessSite of Object.values(witness.sites)) {
      assert.equal(witnessSite.blob, git(realCheckout, "rev-parse", rev + ":" + witnessSite.file));
    }
    assert.equal(path(callee.id, caller.id).found, false);
    const build = spec.environments.build;
    const id = file => build.nodes.find(n => n.files[0] === file).id;
    assert.equal(path(id("dom/media/webrtc/moz.build"), id("third_party/libwebrtc/moz.build"), "build").found, false);
    assert.equal(witness.sites.headerOnly.line, 77);
    assert.equal(witness.sites.headerOnlyGuard.line, 47);
    assert.equal(witness.revision, rev);
    const archived = mcp(json, false, "infra_path", { view, from: caller.id, to: callee.id });
    assert.deepEqual(JSON.parse(archived.result.content[0].text), result);
    const studio = join(out, "studio.html");
    command("build-ui", "--spec", json, "--out", studio, "--no-compress");
    assert.match(readFileSync(studio, "utf8"), /Source witness/);
    assert.match(markdown(json), /webrtc::Call::Create/);
    execFileSync(process.execPath, [validate, json, "--strict"]);
});
