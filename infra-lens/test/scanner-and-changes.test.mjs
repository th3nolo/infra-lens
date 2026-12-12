import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { diffSpecs, exportMarkdown } from "../src/core.mjs";
import { scanRepository } from "../src/scanner.mjs";
import { renderStudioHtml } from "../src/ui-template.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const CLI = resolve(REPO_ROOT, "infra-lens/bin/infra-lens.mjs");
const VALIDATOR = resolve(REPO_ROOT, ".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs");

function makeTempFixture(files) {
  const dir = mkdtempSync(join(tmpdir(), "infra-lens-test-"));
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(dir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

function runCli(args, cwd = REPO_ROOT) {
  return spawnSync("node", [CLI, ...args], { cwd, encoding: "utf8" });
}

test("Issue #3 & #5: Python pip package with console scripts classifies as cli and discovers root manifest package", () => {
  const dir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "semgate"\nversion = "0.4.0"\n\n[project.scripts]\nsemgate = "semgate.cli:main"\nsemgate-hook = "semgate.hook:main"\n`,
    "semgate/cli.py": `def main():\n    print("ok")\n`,
    "integrations/helper.py": `x = 1\n`,
    "sandbox/run.py": `y = 2\n`,
  });
  try {
    const spec = scanRepository(dir, "semgate", "Org");
    assert.equal(spec.project.kind, "cli");
    assert.equal(spec.findings.length, 0, "CLI package should not emit IaC/OTel/rate-limit template noise");
    const nodes = spec.environments.detected.nodes;
    const pkgNode = nodes.find((n) => n.label === "semgate");
    assert.ok(pkgNode, "Expected root package node labeled 'semgate'");
    assert.equal(pkgNode.manifest, "pyproject.toml");
    assert.ok(exportMarkdown(spec).includes("Repository Kind:"));
    assert.ok(renderStudioHtml(spec).includes("kind: cli"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Issue #3 & #5: Loopback stdio MCP server classifies as mcp-server, names from package.json, skips service noise", () => {
  const dir = makeTempFixture({
    "package.json": JSON.stringify({
      name: "openrouter-mcp-server",
      version: "1.0.0",
      bin: { "openrouter-mcp": "./dist/index.js" },
      dependencies: { "@modelcontextprotocol/sdk": "^1.0.0" },
    }),
    "src/server.ts": `import http from "node:http";\nconst server = http.createServer();\nserver.listen(3000, "127.0.0.1");\n`,
  });
  try {
    const spec = scanRepository(dir);
    assert.equal(spec.project.kind, "mcp-server");
    assert.equal(spec.findings.length, 0, "Loopback MCP server should not emit IaC/OTel/rate-limit noise");
    const nodes = spec.environments.detected.nodes;
    assert.ok(nodes.some((n) => n.label === "openrouter-mcp-server"), "Node must use manifest name, not folder name 'src'");
    assert.ok(!nodes.some((n) => n.label === "src"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Issue #3: Library benchmark harness & CLI GitHub Action skip service rules; --kind override forces them", () => {
  const libDir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "sqlbench-harness"\nversion = "0.1.0"\n`,
    "sqlbench/bench.py": `def run():\n    return 42\n`,
  });
  const actionDir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "dep-age-gate"\n[project.scripts]\ndep-age-gate = "dep_age_gate:main"\n`,
    "action/action.yml": `name: Dep Age Gate\nruns:\n  using: composite\n`,
    "dep_age_gate/main.py": `print("check")\n`,
  });
  try {
    const libSpec = scanRepository(libDir);
    assert.equal(libSpec.project.kind, "library");
    assert.equal(libSpec.findings.length, 0);

    const actionSpec = scanRepository(actionDir);
    assert.equal(actionSpec.project.kind, "cli");
    assert.equal(actionSpec.findings.length, 0);

    const forced = scanRepository(libDir, "sqlbench-harness", "Org", { kind: "service" });
    assert.equal(forced.project.kind, "service");
    assert.ok(forced.findings.length >= 3, "Explicit --kind service override must run service rules");
  } finally {
    rmSync(libDir, { recursive: true, force: true });
    rmSync(actionDir, { recursive: true, force: true });
  }
});

test("Issue #4: Source-file evidence detects Rust RateLimiter & read budget; every finding has valid evidence and never cites '.'", () => {
  const dir = makeTempFixture({
    "Cargo.toml": `[package]\nname = "verifiable-exchange-demo"\nversion = "0.1.0"\n`,
    "Dockerfile": `FROM rust:1.82\nCOPY . .\nRUN cargo build --release\n`,
    ".github/workflows/ci.yml": `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: cargo test\n`,
    "services/src/inbox.rs": `use axum::Router;\npub struct RateLimiter { cap: usize }\nimpl RateLimiter { pub fn allow(&self) -> bool { true } }\n`,
    "services/src/feed/limit.rs": `// Second read budget next to RateLimiter in inbox.rs\npub struct ReadBudget { max: usize }\n`,
  });
  try {
    const spec = scanRepository(dir);
    assert.equal(spec.project.kind, "service");
    assert.ok(
      !spec.findings.some((f) => /rate limit/i.test(f.title)),
      "Must detect RateLimiter in services/src/inbox.rs and emit no rate-limiting finding",
    );
    assert.ok(spec.findings.length > 0, "Expected at least present docker-ci finding and absent IaC/OTel findings");

    for (const f of spec.findings) {
      assert.notEqual(f.file, ".", `Finding ${f.id} must never cite "." as its file`);
      assert.ok(f.evidence && typeof f.evidence === "object", `Finding ${f.id} missing evidence object`);
      if (f.evidence.kind === "present") {
        assert.ok(f.evidence.file && f.evidence.file !== ".");
        assert.ok(Number.isInteger(f.evidence.line) && f.evidence.line >= 1);
        assert.equal(f.file, `${f.evidence.file}:${f.evidence.line}`);
      } else {
        assert.equal(f.evidence.kind, "absent");
        assert.ok(f.evidence.scope && Array.isArray(f.evidence.scope.globs) && f.evidence.scope.fileCount > 0);
      }
    }

    // Verify CLI `findings <spec>` prints path:line for present findings
    const tmpSpecPath = join(dir, "spec.json");
    writeFileSync(tmpSpecPath, JSON.stringify(spec, null, 2), "utf8");
    const res = runCli(["findings", tmpSpecPath]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /\.github\/workflows\/ci\.yml:\d+/, "Present finding must print path:line");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Issue #5: Monorepo workspaces produce one node per declared workspace package from manifests", () => {
  const dir = makeTempFixture({
    "package.json": JSON.stringify({ name: "acme-monorepo", private: true, workspaces: ["packages/*"] }),
    "packages/billing/package.json": JSON.stringify({ name: "@acme/billing", version: "1.0.0" }),
    "packages/auth/package.json": JSON.stringify({ name: "@acme/auth", version: "1.0.0" }),
  });
  try {
    const spec = scanRepository(dir);
    const labels = spec.environments.detected.nodes.map((n) => n.label);
    assert.ok(labels.includes("@acme/billing"), `Missing @acme/billing in ${labels.join(", ")}`);
    assert.ok(labels.includes("@acme/auth"), `Missing @acme/auth in ${labels.join(", ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Issue #6: scan --save persists graph, detects empty diff on unchanged tree, detects Dockerfile+CI additions deterministically, and errors when no previous scan exists", () => {
  const repoDir = makeTempFixture({
    "package.json": JSON.stringify({ name: "demo-svc", dependencies: { express: "^4.19.0" } }),
    "src/index.js": `import express from "express";\nconst app = express();\napp.listen(3000);\n`,
  });
  const stateDir = mkdtempSync(join(tmpdir(), "infra-lens-state-"));
  try {
    // 1. changes with no previous scan exits non-zero with clear message
    const noPrev = runCli(["changes", "--project", "demo-svc", "--state", stateDir]);
    assert.notEqual(noPrev.status, 0, "changes with no stored previous scan must exit non-zero");
    assert.match(noPrev.stderr, /No previous scan found/i);

    // 2. First scan --save establishes baseline
    const s1 = runCli(["scan", repoDir, "--name", "demo-svc", "--save", "--state", stateDir]);
    assert.equal(s1.status, 0, s1.stderr);

    // 3. Second scan --save on unchanged tree yields empty diff
    const s2 = runCli(["scan", repoDir, "--name", "demo-svc", "--save", "--state", stateDir]);
    assert.equal(s2.status, 0, s2.stderr);
    const cEmpty = runCli(["changes", "--project", "demo-svc", "--state", stateDir, "--json"]);
    assert.equal(cEmpty.status, 0, cEmpty.stderr);
    const emptyDelta = JSON.parse(cEmpty.stdout);
    assert.equal(emptyDelta.summary.hasChanges, false);
    assert.equal(emptyDelta.summary.totalChanges, 0);

    // 4. Add Dockerfile + GitHub Actions workflow, re-scan --save, verify new ci-cd node & new finding
    writeFileSync(join(repoDir, "Dockerfile"), "FROM node:22-alpine\nCOPY . .\nCMD [\"node\", \"src/index.js\"]\n", "utf8");
    mkdirSync(join(repoDir, ".github/workflows"), { recursive: true });
    writeFileSync(
      join(repoDir, ".github/workflows/ci.yml"),
      "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n",
      "utf8",
    );

    const s3 = runCli(["scan", repoDir, "--name", "demo-svc", "--save", "--state", stateDir]);
    assert.equal(s3.status, 0, s3.stderr);

    const cChanged1 = runCli(["changes", "--project", "demo-svc", "--state", stateDir, "--json"]);
    const cChanged2 = runCli(["changes", "--project", "demo-svc", "--state", stateDir, "--json"]);
    assert.equal(cChanged1.status, 0, cChanged1.stderr);
    assert.equal(cChanged1.stdout, cChanged2.stdout, "Diff JSON must be byte-identical deterministic");

    const delta = JSON.parse(cChanged1.stdout);
    assert.equal(delta.summary.hasChanges, true);
    assert.ok(delta.addedNodes.some((n) => n.id === "ci-cd"), "Expected new ci-cd node when workflow + Dockerfile added");
    assert.ok(delta.newFindings.some((f) => /Dockerfile exists/i.test(f.title)), "Expected new Dockerfile CI finding");

    // 5. Verify saved graph validates strictly and renders Markdown & Studio changes block
    const savedGraphPath = join(stateDir, "demo-svc", "graph.json");
    const val = spawnSync("node", [VALIDATOR, savedGraphPath, "--strict"], { encoding: "utf8" });
    assert.equal(val.status, 0, val.stdout + val.stderr);

    const mdRes = runCli(["export-md", "--spec", savedGraphPath]);
    assert.equal(mdRes.status, 0, mdRes.stderr);
    assert.ok(mdRes.stdout.includes("## Changes Since Previous Scan"));

    const uiOut = join(stateDir, "demo-studio.html");
    const uiRes = runCli(["build-ui", "--spec", savedGraphPath, "--out", uiOut]);
    assert.equal(uiRes.status, 0, uiRes.stderr);

    // 6. Verify MCP infra_changes tool
    const mcpReqs = [
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "infra_changes", arguments: { projectId: "demo-svc", stateDir } } },
    ].map((x) => JSON.stringify(x)).join("\n") + "\n";
    const mcpRes = spawnSync("node", [CLI, "mcp", "--spec", savedGraphPath], { input: mcpReqs, encoding: "utf8" });
    assert.equal(mcpRes.status, 0, mcpRes.stderr);
    const mcpPayload = JSON.parse(JSON.parse(mcpRes.stdout.trim()).result.content[0].text);
    assert.equal(mcpPayload.exportKind, "infra-scan-diff");
    assert.equal(mcpPayload.summary.hasChanges, true);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  }
});
