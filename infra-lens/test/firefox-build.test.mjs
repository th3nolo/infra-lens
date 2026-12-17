import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
