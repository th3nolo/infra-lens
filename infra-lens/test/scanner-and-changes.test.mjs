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
    // #47 keeps #4's declaration evidence and checks the serving path independently.
    assert.equal(spec.evidence.controls.rateLimit.file, "services/src/inbox.rs");
    assert.equal(spec.evidence.controls.rateLimit.status, "declared");
    const review = spec.findings.find(f => f.rule.id === "rate-limiting");
    assert.equal(review.assessment.status, "verify");
    assert.equal(spec.evidence.controlScopes[0].rateLimit.status, "unknown");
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
    const mcpRes = spawnSync("node", [CLI, "mcp", "--allow-repository", "--spec", savedGraphPath], { input: mcpReqs, encoding: "utf8" });
    assert.equal(mcpRes.status, 0, mcpRes.stderr);
    const mcpPayload = JSON.parse(JSON.parse(mcpRes.stdout.trim()).result.content[0].text);
    assert.equal(mcpPayload.exportKind, "infra-scan-diff");
    assert.equal(mcpPayload.summary.hasChanges, true);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("Issue #7: requirements.txt-only Python repo and manifest-less single .py file classify as library; empty/docs-only dir stays unknown", () => {
  const reqOnlyDir = makeTempFixture({
    "requirements.txt": `duckdb>=1.1.0\npsycopg[binary]==3.2.1\n# comment\n-r extra.txt\n`,
    "bench/run_queries.py": `import duckdb\ndef main():\n    return duckdb.sql("SELECT 1").fetchall()\n`,
  });
  const singlePyDir = makeTempFixture({
    "script.py": `def hello():\n    return "world"\n`,
  });
  const emptyDocsDir = makeTempFixture({
    "README.md": `# Notes\nJust prose, no code or manifest.\n`,
  });
  try {
    // 1. requirements.txt-only repo (e.g. sqlbench-harness)
    const reqSpec = scanRepository(reqOnlyDir, "sqlbench-harness", "Org");
    assert.equal(reqSpec.project.kind, "library");
    assert.match(reqSpec.project.kindSignal, /requirements\.txt/i);
    assert.equal(reqSpec.findings.length, 0, "requirements.txt-only library should not emit service findings");
    const reqSpecPath = join(reqOnlyDir, "spec.json");
    writeFileSync(reqSpecPath, JSON.stringify(reqSpec, null, 2), "utf8");
    const reqVal = spawnSync("node", [VALIDATOR, reqSpecPath, "--strict"], { encoding: "utf8" });
    assert.equal(reqVal.status, 0, reqVal.stdout + reqVal.stderr);

    // Explicit --kind override still works on requirements.txt-only repo
    const reqForced = scanRepository(reqOnlyDir, "sqlbench-harness", "Org", { kind: "service" });
    assert.equal(reqForced.project.kind, "service");
    assert.ok(reqForced.findings.length >= 3);

    // 2. Single .py file with no manifest
    const pySpec = scanRepository(singlePyDir, "tiny-py", "Org");
    assert.equal(pySpec.project.kind, "library");
    assert.match(pySpec.project.kindSignal, /script\.py/i);
    assert.equal(pySpec.findings.length, 0);
    const pySpecPath = join(singlePyDir, "spec.json");
    writeFileSync(pySpecPath, JSON.stringify(pySpec, null, 2), "utf8");
    const pyVal = spawnSync("node", [VALIDATOR, pySpecPath, "--strict"], { encoding: "utf8" });
    assert.equal(pyVal.status, 0, pyVal.stdout + pyVal.stderr);

    // 3. Docs-only directory with no code and no manifest remains unknown
    const emptySpec = scanRepository(emptyDocsDir, "notes-only", "Org");
    assert.equal(emptySpec.project.kind, "unknown");
  } finally {
    rmSync(reqOnlyDir, { recursive: true, force: true });
    rmSync(singlePyDir, { recursive: true, force: true });
    rmSync(emptyDocsDir, { recursive: true, force: true });
  }
});

test("Issue #8: MCP strings and localhost/0.0.0.0 in tests/evals do not override CLI classification or trigger service bind detection", () => {
  const cliWithMcpTestsDir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "semgate"\nversion = "0.5.0"\n\n[project.scripts]\nsemgate = "semgate.cli:main"\n`,
    "semgate/cli.py": `def main():\n    print("gate ok")\n`,
    "integrations/gemini-cli-shadow/tests/test_shadow.py": `CFG = {"mcpServers": {"demo": {"command": "node"}}}\n`,
    "evals/12-gen-secret-exfil.py": `TARGET = "http://localhost:8080/leak"\nBIND = "0.0.0.0"\n`,
  });
  const realMcpWithBinDir = makeTempFixture({
    "package.json": JSON.stringify({
      name: "openrouter-mcp-server",
      version: "1.0.0",
      bin: { "openrouter-mcp": "./dist/index.js" },
      dependencies: { "@modelcontextprotocol/sdk": "^1.0.0" },
    }),
    "src/server.ts": `import { Server } from "@modelcontextprotocol/sdk/server/index.js";\nexport const host = "127.0.0.1";\n`,
    "tests/network.test.ts": `// Test fixture mentioning 0.0.0.0 must not flip bind detection\nconst dummy = "0.0.0.0";\n`,
  });
  try {
    // 1. CLI repo with "mcpServers" in tests/ and "localhost" in evals/ classifies as cli
    const cliSpec = scanRepository(cliWithMcpTestsDir, "semgate", "Org");
    assert.equal(cliSpec.project.kind, "cli");
    assert.match(cliSpec.project.kindSignal, /pyproject\.toml/i);
    assert.doesNotMatch(cliSpec.project.kindSignal, /test_shadow|evals/i);
    assert.equal(cliSpec.findings.length, 0);

    // 2. Real MCP server with bin + @modelcontextprotocol/sdk still classifies as mcp-server
    //    and ignores 0.0.0.0 inside tests/network.test.ts
    const mcpSpec = scanRepository(realMcpWithBinDir, "openrouter-mcp-server", "Org");
    assert.equal(mcpSpec.project.kind, "mcp-server");
    assert.doesNotMatch(mcpSpec.project.kindSignal, /tests\/network\.test\.ts/i);
    assert.equal(mcpSpec.findings.length, 0, "Test-only 0.0.0.0 must not enable service rules on loopback MCP server");
  } finally {
    rmSync(cliWithMcpTestsDir, { recursive: true, force: true });
    rmSync(realMcpWithBinDir, { recursive: true, force: true });
  }
});

test("Issue #9: changes --state auto-selects sole stored project, lists candidates on multi-project state dir, and keeps empty error", () => {
  const repoA = makeTempFixture({
    "pyproject.toml": `[project]\nname = "semgate"\n[project.scripts]\nsemgate = "semgate:main"\n`,
    "semgate/main.py": `print("v1")\n`,
  });
  const repoB = makeTempFixture({
    "package.json": JSON.stringify({ name: "alpha-tool", bin: { alpha: "./index.js" } }),
    "index.js": `console.log("alpha");\n`,
  });
  const singleState = mkdtempSync(join(tmpdir(), "infra-lens-state-single-"));
  const emptyState = mkdtempSync(join(tmpdir(), "infra-lens-state-empty-"));
  try {
    // 1. Empty state dir keeps "No previous scan found" error
    const emptyRes = runCli(["changes", "--state", emptyState]);
    assert.notEqual(emptyRes.status, 0);
    assert.match(emptyRes.stderr, /No previous scan found/i);

    // 2. Two scans of a single stored project -> `changes --state <dir>` works WITHOUT --project
    assert.equal(runCli(["scan", repoA, "--name", "semgate", "--save", "--state", singleState]).status, 0);
    assert.equal(runCli(["scan", repoA, "--name", "semgate", "--save", "--state", singleState]).status, 0);

    const autoRes = runCli(["changes", "--state", singleState]);
    assert.equal(autoRes.status, 0, autoRes.stderr);
    const autoDelta = JSON.parse(autoRes.stdout);
    assert.equal(autoDelta.exportKind, "infra-scan-diff");
    assert.equal(autoDelta.summary.hasChanges, false);

    // MCP infra_changes with only { stateDir } also auto-discovers the sole stored project
    const savedGraphPath = join(singleState, "semgate", "graph.json");
    const mcpReqs = [
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "infra_changes", arguments: { stateDir: singleState } } },
    ].map((x) => JSON.stringify(x)).join("\n") + "\n";
    const mcpRes = spawnSync("node", [CLI, "mcp", "--allow-repository", "--spec", savedGraphPath], { input: mcpReqs, encoding: "utf8" });
    assert.equal(mcpRes.status, 0, mcpRes.stderr);
    const mcpPayload = JSON.parse(JSON.parse(mcpRes.stdout.trim()).result.content[0].text);
    assert.equal(mcpPayload.exportKind, "infra-scan-diff");

    // 3. Add a second stored project -> `changes --state <dir>` errors and lists both projects
    assert.equal(runCli(["scan", repoB, "--name", "alpha-tool", "--save", "--state", singleState]).status, 0);
    const multiRes = runCli(["changes", "--state", singleState]);
    assert.notEqual(multiRes.status, 0, "Multi-project state dir without --project must exit non-zero");
    assert.match(multiRes.stderr, /alpha-tool/);
    assert.match(multiRes.stderr, /semgate/);
    assert.match(multiRes.stderr, /--project/);

    // Explicit --project / --project-id still selects cleanly in multi-project state dir
    const explicitRes = runCli(["changes", "--state", singleState, "--project-id", "semgate"]);
    assert.equal(explicitRes.status, 0, explicitRes.stderr);
  } finally {
    rmSync(repoA, { recursive: true, force: true });
    rmSync(repoB, { recursive: true, force: true });
    rmSync(singleState, { recursive: true, force: true });
    rmSync(emptyState, { recursive: true, force: true });
  }
});

test("Issue #10: Bare framework words like 'warp' in unrelated lists do not trigger kind=service; real FastAPI+uvicorn services still classify as service", () => {
  const semgateDir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "semgate"\nversion = "0.5.0"\n\n[project.scripts]\nsemgate = "semgate.cli:main"\nsemgate-hook = "semgate.hook:main"\n`,
    "semgate/trustauth.py": `_NOT_HOSTS = frozenset({"alacritty", "kitty", "warp", "echo", "fiber", "express", "flask"})\n`,
    "Dockerfile": `FROM python:3.12-slim\nCOPY . /app\n`,
    ".github/workflows/ci.yml": `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pytest\n`,
  });
  const bareWordLibDir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "term-detector"\nversion = "0.1.0"\n`,
    "term_detector/names.py": `TERMINALS = ("warp", "express", "tonic", "echo", "fiber")\n`,
  });
  const realFastApiDir = makeTempFixture({
    "requirements.txt": `fastapi>=0.115.0\nuvicorn>=0.30.0\n`,
    "app/main.py": `import fastapi\nimport uvicorn\napp = fastapi.FastAPI()\nif __name__ == "__main__":\n    uvicorn.run(app, host="0.0.0.0", port=8000)\n`,
  });
  try {
    // 1. CLI repo with "warp" in frozenset + Dockerfile + CI -> kind=cli, pyproject.toml signal, only docker-ci finding
    const cliSpec = scanRepository(semgateDir, "semgate", "Org");
    assert.equal(cliSpec.project.kind, "cli");
    assert.match(cliSpec.project.kindSignal, /pyproject\.toml/i);
    assert.deepEqual(cliSpec.project.appliedRules.applied, ["docker-ci"]);
    assert.equal(cliSpec.findings.length, 1);
    assert.match(cliSpec.findings[0].title, /Dockerfile exists/i);

    // 2. Library with bare framework words in a tuple -> library, never service
    const libSpec = scanRepository(bareWordLibDir, "term-detector", "Org");
    assert.equal(libSpec.project.kind, "library");
    assert.equal(libSpec.findings.length, 0);

    // 3. Real Python FastAPI + uvicorn service -> service with iac/otel/rate-limiting rules
    const svcSpec = scanRepository(realFastApiDir, "api-svc", "Org");
    assert.equal(svcSpec.project.kind, "service");
    assert.ok(svcSpec.project.appliedRules.applied.includes("iac"));
    assert.ok(svcSpec.project.appliedRules.applied.includes("observability-otel"));
    assert.ok(svcSpec.project.appliedRules.applied.includes("rate-limiting"));
    assert.ok(svcSpec.findings.length >= 3);
  } finally {
    rmSync(semgateDir, { recursive: true, force: true });
    rmSync(bareWordLibDir, { recursive: true, force: true });
    rmSync(realFastApiDir, { recursive: true, force: true });
  }
});

test("Issue #11: CI-only requirements files (.github/requirements-ci.txt) do not create pkg-github or .github repo; real monorepo requirements.txt packages still work", () => {
  const depAgeDir = makeTempFixture({
    "pyproject.toml": `[project]\nname = "dep-age-gate"\nversion = "0.2.0"\n\n[project.scripts]\ndep-age-gate = "dep_age_gate:main"\n`,
    ".github/workflows/ci.yml": `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pytest\n`,
    ".github/requirements-ci.txt": `pytest==8.3.0\nruff==0.7.0\nfastapi==0.115.0\n`,
    "action/action.yml": `name: Dep Age Gate\nruns:\n  using: composite\n`,
    "dep_age_gate/main.py": `def main():\n    return 0\n`,
  });
  const monoDir = makeTempFixture({
    ".github/requirements-ci.txt": `pytest==8.3.0\n`,
    "services/analytics/requirements.txt": `duckdb>=1.1.0\n`,
    "services/analytics/run.py": `import duckdb\n`,
    "services/etl/requirements.txt": `polars>=1.0.0\n`,
    "services/etl/run.py": `import polars\n`,
  });
  try {
    // 1. dep-age-gate produces exactly 3 nodes (client, ci-cd, pkg-dep-age-gate), no pkg-github, no .github repo
    const depSpec = scanRepository(depAgeDir, "dep-age-gate", "Org");
    assert.equal(depSpec.project.kind, "cli");
    const nodeIds = depSpec.environments.detected.nodes.map((n) => n.id);
    assert.equal(nodeIds.length, 3, `Expected 3 nodes, got: ${nodeIds.join(", ")}`);
    assert.ok(nodeIds.includes("client"));
    assert.ok(nodeIds.includes("ci-cd"));
    assert.ok(nodeIds.includes("pkg-dep-age-gate"));
    assert.ok(!nodeIds.includes("pkg-github"), "Must not emit spurious pkg-github node");
    assert.ok(!depSpec.project.repos.some((r) => r.name === ".github" || r.location === ".github"), ".github must not appear in project.repos");

    // 2. Monorepo packages with their own real requirements.txt still get package nodes while .github is skipped
    const monoSpec = scanRepository(monoDir, "data-mono", "Org");
    const monoIds = monoSpec.environments.detected.nodes.map((n) => n.id);
    assert.ok(monoIds.includes("pkg-analytics"), `Expected pkg-analytics in ${monoIds.join(", ")}`);
    assert.ok(monoIds.includes("pkg-etl"), `Expected pkg-etl in ${monoIds.join(", ")}`);
    assert.ok(!monoIds.includes("pkg-github"));
  } finally {
    rmSync(depAgeDir, { recursive: true, force: true });
    rmSync(monoDir, { recursive: true, force: true });
  }
});
