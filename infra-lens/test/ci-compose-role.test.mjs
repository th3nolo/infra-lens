import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanRepository } from "../src/scanner.mjs";
import { dispatchTool } from "../src/engine.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const ci = ".github/workflows/images.yml";
const compose = "pkg/utils/ci/docker/docker-compose.yml";
const artifact = "pkg/utils/ci/docker/builder.dockerfile";
const config = [
  "services:",
  "  builder:",
  "    image: ghcr.io/acme/builder",
  "    build:",
  "      context: ../../../..",
  `      dockerfile: ${artifact}`,
].join("\n");
const build = `docker compose --file ${compose} build builder`;
function fixture(t, commands = [], extras = {}, path = compose) {
  const repo = mkdtempSync(join(tmpdir(), "compose-role-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  for (const [file, text] of Object.entries({
    "pyproject.toml": '[project]\nname = "demo"\nversion = "1.0.0"\n',
    "src/demo.py": "MONTHS = 12\n",
    [path]: config,
    [artifact]: "from scratch\n",
    [ci]: "on: push\njobs:\n  image:\n    runs-on: ubuntu-latest\n    steps:\n" +
      commands.map(command => "      - run: " + command).join("\n"),
    ...extras,
  })) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  }
  return repo;
}

test("a corroborated CI build Compose stays inventoried without classifying a library as a service", t => {
  const repo = fixture(t, [build, `docker compose -f ${compose} push builder`]);
  const cliResult = JSON.parse(execFileSync(process.execPath, [cli, "scan", repo, "--json"], {encoding: "utf8"}));
  const mcpResult = dispatchTool({}, "infra_scan_repo", {repoPath: repo});
  for (const spec of [cliResult, mcpResult]) {
    assert.equal(spec.project.kind, "library");
    assert.equal(spec.evidence.deployManifest, false);
    assert.ok(spec.project.coverage.analyzed.includes(compose));
    assert.deepEqual(spec.evidence.ciComposeBuilders, [{file: ci, line: 6, compose}]);
    const found = spec.evidence.imageCoverage.artifacts.find(a => a.file === artifact);
    assert.equal(found.status, "configured");
    assert.equal(found.builds[0].compose.file, compose);
  }
});

test("ordinary, conflicting, unsupported and uncorroborated Compose keep deployment behavior", t => {
  for (const [commands, extras, path] of [
    [[], {}, compose],
    [[build, `docker compose -f ${compose} up -d`], {}, compose],
    [[build, `docker compose -f ${compose} push && docker compose -f ${compose} up`], {}, compose],
    [[build], {[compose]: config + '\n    ports:\n      - "8080:80"'}, compose],
    [[build], {[compose]: config + "\ninclude: [extra.yaml]"}, compose],
    [[build], {[compose]: config + "\n  another:\n    image: redis"}, compose],
    [["docker compose -f compose.yml build builder"], {}, "compose.yml"],
  ]) {
    const spec = scanRepository(fixture(t, commands, extras, path));
    assert.equal(spec.project.kind, "service");
    assert.equal(spec.evidence.deployManifest, true);
    assert.equal(spec.evidence.ciComposeBuilders, undefined);
    assert.ok(spec.evidence.files.deployManifest.includes(path));
  }
  const hybrid = scanRepository(fixture(t, [build], {"apps/service/compose.yaml": "services: {}\n"}));
  assert.equal(hybrid.project.kind, "service");
  assert.deepEqual(hybrid.evidence.files.deployManifest, ["apps/service/compose.yaml"]);
  assert.equal(hybrid.evidence.ciComposeBuilders[0].compose, compose);
});

test("classification preserves ordinary Compose precedence when a CI-path candidate is not corroborated", t => {
  const spec = scanRepository(fixture(t, [], {"apps/service/compose.yaml": "services: {}\n"}));
  assert.deepEqual(spec.evidence.files.deployManifest, [compose, "apps/service/compose.yaml"]);
  assert.equal(spec.project.kindSignal, `Container service compose detected (${compose})`);
});

function workflowWithDirectory(dir, commands, nameFirst = false) {
  return "on: push\njobs:\n  image:\n    runs-on: ubuntu-latest\n    steps:\n" + commands.map(command =>
    (nameFirst ? "      - name: Container step\n        " : "      - ") +
    "working-directory: " + dir + "\n        run: " + command + "\n").join("");
}

test("a working-directory step resolves the same relative Compose citation in either key order", t => {
  for (const nameFirst of [false, true]) {
    const spec = scanRepository(fixture(t, [], {
      [ci]: workflowWithDirectory(dirname(compose), [
        "docker compose -f docker-compose.yml build builder",
        "docker compose -f docker-compose.yml push builder",
      ], nameFirst),
    }));
    assert.equal(spec.project.kind, "library");
    assert.deepEqual(spec.evidence.files.deployManifest, []);
    assert.deepEqual(spec.evidence.ciComposeBuilders, [{file: ci, line: nameFirst ? 8 : 7, compose}]);
  }
});

test("a relative runtime command or unresolved working directory cannot corroborate CI-only Compose", t => {
  const buildWorkflow = workflowWithDirectory(dirname(compose), ["docker compose -f docker-compose.yml build builder"], true);
  for (const directory of [dirname(compose), "${{ inputs.directory }}"]) {
    const spec = scanRepository(fixture(t, [], {
      [ci]: buildWorkflow + "      - working-directory: " + directory +
        "\n        run: docker compose -f docker-compose.yml up -d\n",
    }));
    assert.equal(spec.project.kind, "service");
    assert.ok(spec.evidence.files.deployManifest.includes(compose));
    assert.equal(spec.evidence.ciComposeBuilders, undefined);
  }
});
