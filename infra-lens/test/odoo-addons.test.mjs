import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { odooManifest } from "../src/odoo-addons.mjs";
import { dispatchTool } from "../src/engine.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8" });
const parse = text => odooManifest("addons/foo/__manifest__.py", text);

test("Odoo manifests read literal declarations, not nested fields or documentation", () => {
  const actual = parse([
    "# depends: ['comment']", "{", "'description': '''",
    '"depends": ["fake"]', "''',", "'nested': {'depends': ['fake']},",
    "'depends': [", "'sale', # source site", '"digest",', "'sale',", "],", "}",
  ].join("\n"));
  assert.equal(actual.status, "declared");
  assert.deepEqual(actual.dependencies, [{ name: "sale", line: 8 }, { name: "digest", line: 9 }]);
  assert.deepEqual(parse("{'depends': []}").dependencies, []);
  assert.equal(parse("{'name': 'Depends on something'}").status, "not-declared");
});

test("Odoo manifests fail closed on dynamic dependency lists and dictionary overrides", () => {
  for (const input of [
    "{'depends': dependencies}", "{'depends': ['sale', *other]}", "{'depends': ['sa' 'le']}",
    "{'depends': ['sale']} | other", "{'depends': ['sale'], **other}", "{'depends': ['sale'], 'depends': []}",
    "{'depends': ['sale'}", "from x import deps\n{'depends': deps}", "{'depends': ['sale']}\ncall()",
    "{'depends': ['sale'], 'description': '''" + "x".repeat(270_000) + "'''}",
  ]) {
    const result = parse(input);
    assert.equal(result.status, "unsupported");
    assert.deepEqual(result.dependencies, []);
  }
});

test("Odoo addon edges retain direction and source evidence through CLI, MCP and Studio", t => {
  const root = mkdtempSync(join(tmpdir(), "odoo-graph-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "project");
  const add = (path, text) => {
    const file = join(checkout, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  add("addons/sale_management/__manifest__.py", "{'depends': [\n 'sale', 'missing', 'duplicate', 'computed',\n]}");
  add("addons/sale/__manifest__.py", "{'depends': []}");
  add("addons/sale_management/models.py", "class SaleOrder:\n    _inherit = 'sale.order'\n");
  add("addons/duplicate/__manifest__.py", "{'name': 'One'}");
  add("addons-extra/duplicate/__manifest__.py", "{'name': 'Two'}");
  add("addons/computed/__manifest__.py", "{'depends': get_addons()}");
  const path = join(root, "snapshot.json");
  run("scan", checkout, "--include-excerpts", "--out", path);
  const spec = JSON.parse(readFileSync(path, "utf8"));
  const addonEdges = spec.environments.detected.edges.filter(edge => edge.kind === "odoo-depends");
  assert.equal(addonEdges.length, 1);
  const { from, to, evidence } = addonEdges[0];
  assert.equal(evidence.file, "addons/sale_management/__manifest__.py");
  assert.equal(evidence.line, 2);
  assert.match(evidence.excerpt, /'sale'/);
  assert.deepEqual(spec.evidence.odoo.unresolved.map(x => x.reason),
    ["not-scanned", "ambiguous-name", "unsupported-manifest"]);
  const cliPath = JSON.parse(run("path", "--from", from, "--to", to, "--spec", path, "--json"));
  const mcpPath = dispatchTool(spec, "infra_path", { from, to });
  assert.deepEqual(cliPath, mcpPath);
  assert.deepEqual(cliPath.edges[0].evidence, evidence);
  assert.equal(dispatchTool(spec, "infra_path", { from: to, to: from }).found, false);
  const html = join(root, "studio.html");
  run("build-ui", "--spec", path, "--out", html, "--no-compress");
  assert.match(readFileSync(html, "utf8"), /odoo-depends/);
  const plain = dispatchTool({}, "infra_scan_repo", { repoPath: checkout });
  assert.equal(plain.environments.detected.edges.find(edge => edge.kind === "odoo-depends").evidence.excerpt, null);
});

test("a colocated Odoo manifest does not redress or disconnect an existing Node service", t => {
  const root = mkdtempSync(join(tmpdir(), "odoo-mixed-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const addon = join(root, "addons", "sale");
  mkdirSync(addon, { recursive: true });
  writeFileSync(join(addon, "package.json"), JSON.stringify({ name: "store-service", dependencies: { express: "4.18.2" } }));
  writeFileSync(join(addon, "server.js"), 'const express = require("express");\nconst app = express();\napp.listen(8080);\n');
  const before = dispatchTool({}, "infra_scan_repo", { repoPath: root });
  writeFileSync(join(addon, "__manifest__.py"), "{'depends': ['digest']}");
  const dep = join(root, "addons", "digest");
  mkdirSync(dep);
  writeFileSync(join(dep, "__manifest__.py"), "{'depends': []}");
  const after = dispatchTool({}, "infra_scan_repo", { repoPath: root });
  const find = scan => scan.environments.detected.nodes.find(node => node.id === "pkg-store-service");
  const original = find(before), mixed = find(after);
  assert.ok(original && mixed);
  assert.notEqual(original.badge, "Odoo addon");
  for (const key of ["badge", "role", "manifest", "location", "repo"]) assert.equal(mixed[key], original[key]);
  assert.equal(before.evidence.httpServer, true);
  assert.equal(after.evidence.httpServer, true);
  assert.deepEqual(after.evidence.files.httpServer, before.evidence.files.httpServer);
  const incoming = scan => scan.environments.detected.edges.find(edge => edge.from === "client" && edge.to === original.id);
  assert.ok(incoming(before));
  assert.equal(incoming(after)?.label, incoming(before).label);
  assert.ok(after.environments.detected.edges.some(edge => edge.from === mixed.id && edge.kind === "odoo-depends"));
  assert.ok(!after.environments.detected.edges.some(edge => edge.from === "client" && edge.to === "pkg-digest"));
});

test("strict spec validation recognizes the scanner's Odoo manifest edges without weakening their provenance", t => {
  const root = mkdtempSync(join(tmpdir(), "odoo-strict-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "source");
  const save = (file, text) => {
    const full = join(checkout, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  save("addons/sale_management/__manifest__.py", "{'depends': ['sale']}");
  save("addons/sale/__manifest__.py", "{'depends': []}");
  save("addons/sale_management/package.json", '{"name":"sales-ui"}');
  const file = join(root, "snapshot.json");
  const validator = fileURLToPath(new URL(
    "../../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs", import.meta.url));
  const validate = () => spawnSync(process.execPath, [validator, file, "--strict"], { encoding: "utf8" });

  for (const flags of [[], ["--include-excerpts"]]) {
    run("scan", checkout, "--out", file, ...flags);
    const result = validate();
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }

  const original = JSON.parse(readFileSync(file, "utf8"));
  for (const corrupt of [
    edge => { delete edge.evidence; },
    edge => { edge.evidence.kind = "manifest"; },
    edge => { edge.kind = "build"; },
    edge => { edge.file = "addons/sale_management/package.json:1"; },
    edge => { edge.evidence.line = 999; edge.file = edge.evidence.file + ":999"; },
    edge => { edge.source = edge.evidence.file; },
    edge => { edge.target = "unrelated"; },
    edge => { [edge.from, edge.to] = [edge.to, edge.from]; },
  ]) {
    const spec = structuredClone(original);
    corrupt(spec.environments.detected.edges.find(edge => edge.kind === "odoo-depends"));
    writeFileSync(file, JSON.stringify(spec));
    const result = validate();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /invalid edge citation|invalid Odoo addon evidence/);
  }
});
