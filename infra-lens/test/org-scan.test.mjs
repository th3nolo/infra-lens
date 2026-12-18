import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exportMermaid } from "../src/core.mjs";
import { findPath } from "../src/path.mjs";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { scanOrganization } from "../src/org-scan.mjs";

const scannedAt = "2026-12-18T00:00:00.000Z";
const site = line => ({ file: "go.mod", line, text: "github.com/example/dependency v1.0.0" });
const source = {
  nodes: [
    { id: "fork", repo: "Org/Dep", upstream: "Upstream/Dep" },
    { id: "external", repo: "External/Lib" },
    { id: "undetermined", repo: null },
  ],
  edges: [
    { to: "fork", kind: "manifest", scope: "require", declared: "a", version: "v1.2.3", sites: [site(1)], identity: { match: "upstream" } },
    { to: "fork", kind: "manifest", scope: "require", declared: "b", version: "v1.3.0", sites: [site(2)], identity: { match: "upstream" } },
    { to: "fork", kind: "submodule", declared: "c", sites: [site(3)] },
    { to: "external", kind: "manifest", declared: "d", sites: [site(4)] },
    { to: "undetermined", kind: "manifest", declared: "e", sites: [site(5)] },
  ],
};

function checkout(root, name, contents = Array(5).fill(site(1).text).join("\n") + "\n") {
  const path = join(root, name);
  mkdirSync(path);
  execFileSync("git", ["init", "-q", path]);
  writeFileSync(join(path, "go.mod"), contents);
  execFileSync("git", ["-C", path, "add", "go.mod"]);
  execFileSync("git", ["-C", path, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qm", "initial"]);
  return execFileSync("git", ["-C", path, "rev-parse", "HEAD"], {encoding: "utf8"}).trim();
}

test("organization joins case-insensitive repo IDs, not upstreams, and retains distinct declaration sites", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const pins = Object.fromEntries(["app", "dep", "upstream", "wrong"].map(folder => [folder, checkout(dir, folder)]));
  const commitSha = pins.app;
  const inventory = {
    version: 1, organization: "Cross-repo sample",
    repositories: [
      { repo: "org/App", checkout: "app", revision: commitSha },
      { repo: "ORG/dep", checkout: "dep" },
      { repo: "upstream/dep", checkout: "upstream" },
      { repo: "org/missing", checkout: "missing" },
      { repo: "org/wrong", checkout: "wrong", revision: "b".repeat(40) },
    ],
  };
  const report = scanOrganization(inventory, dir, { scan(path, id, _org, options) {
    assert.equal(options.includeDependencies, true);
    return { scanMeta: { commitSha: pins[path.split(/[\\/]/).pop()], scannedAt },
      dependencies: id === "org/app" ? source : { nodes: [], edges: [] } };
  } });
  assert.deepEqual(report.org.repos.map(row => row.id), ["org/app", "org/dep", "upstream/dep"]);
  assert.ok(report.org.repos.every(row => row.commitSha === pins[row.path] && row.scannedAt === scannedAt));
  const joined = report.org.edges.filter(edge => edge.inSet);
  assert.deepEqual(joined.map(edge => [edge.from, edge.to, edge.kind]), [
    ["org/app", "org/dep", "manifest"], ["org/app", "org/dep", "submodule"],
  ]);
  assert.deepEqual(joined[0].sites.map(witness => [witness.line, witness.version, witness.revision]), [
    [1, "v1.2.3", commitSha], [2, "v1.3.0", commitSha],
  ]);
  assert.equal(joined[0].upstream, "upstream/dep");
  assert.equal(report.org.edges.find(edge => edge.to === "external/lib").inSet, false);
  assert.deepEqual(report.org.unmatched.map(row => [row.from, row.reason]), [
    ["org/missing", "scan-failed"], ["org/wrong", "scan-failed"], ["org/app", "unresolved-destination"],
  ]);
  const route = findPath(report, { from: "org_repo_0", to: "org_repo_1", view: "organization" });
  assert.equal(route.found, true);
  assert.deepEqual(route.edges[0].evidence, {
    file: "go.mod", line: 1, excerpt: site(1).text,
    revision: commitSha, repo: "org/app", kind: "manifest",
  });
  assert.notEqual(route.edges[0].inferred, true);
  assert.equal(report.org.unmatchedSummary.total, report.org.unmatched.length);
  assert.equal(report.org.unmatchedSummary.failedScans, 2);
  assert.equal(report.org.unmatchedSummary.unknownDestination, 1);
  assert.equal(report.org.unmatchedSummary.inventoryCandidates, 0);
  assert.deepEqual(report.org.unmatchedSummary.external, { edges: 1, sites: 1 });
  const mermaid = exportMermaid(report);
  assert.match(mermaid, /org_repo_0 -->\|"manifest · go.mod:1"\| org_repo_1/);
  assert.match(mermaid, /org_repo_0 -->\|"submodule · go.mod:3"\| org_repo_1/);
  assert.doesNotMatch(mermaid, /-->.*org_repo_2/);
});

test("duplicate canonical inventory identities cannot compete for a join", () => {
  assert.throws(() => scanOrganization({ version: 1, repositories: [
    { repo: "Org/Repo", checkout: "a" }, { repo: "org/repo", checkout: "b" },
  ] }, "."), /Duplicate repository identity/);
});


test("pinned output excludes independently unverifiable line and directory claims", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const commitSha = checkout(dir, "forged-line");
  const treeSha = checkout(dir, "forged-directory");
  const report = scanOrganization({ version: 1, repositories: [
    { repo: "org/forged-line", checkout: "forged-line", revision: commitSha },
    { repo: "org/forged-directory", checkout: "forged-directory", revision: treeSha },
  ] }, dir, { scan(_path, id) {
    const forgedLine = id.endsWith("line");
    return {
      scanMeta: { commitSha: forgedLine ? commitSha : treeSha, scannedAt },
      dependencies: {
        nodes: [{ id: "node", repo: "org/dependency" }],
        edges: [{ to: "node", kind: forgedLine ? "manifest" : "vendored", sites: [
          forgedLine ? { ...site(1), text: "foreign bytes" }
            : { file: "contrib/absent", line: null, text: "contrib/absent", kind: "directory" },
        ] }],
      },
    };
  } });
  assert.equal(report.org.repos.length, 0);
  assert.equal(report.org.edges.length, 0);
  assert.deepEqual(report.org.unmatched.map(row => row.reason), ["scan-failed", "scan-failed"]);
  assert.match(report.org.unmatched[0].detail, /No matching pinned Git object/);
  assert.match(report.org.unmatched[1].detail, /does not match pinned Git bytes/);
});

test("Go publisher joins require pinned evidence, unique inventory membership and no stronger mapping", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-publisher-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const name = "go.example.org/vanity/v2";
  const source = { repo: "org/source", checkout: "source",
    revision: checkout(dir, "source", "module github.com/org/source\n\nrequire " + name + " v2.0.0\n") };
  const publisher = { repo: "org/publisher", checkout: "publisher", revision: checkout(dir, "publisher", "module " + name + "\n") };
  const duplicate = { repo: "org/duplicate", checkout: "duplicate", revision: checkout(dir, "duplicate", "module " + name + "\n") };
  const run = (repositories, dependencyMap) => scanOrganization({ version: 1, repositories, dependencyMap }, dir).org;
  const edges = run([source, publisher]).edges;
  assert.equal(edges.length, 1);
  assert.equal(edges[0].to, publisher.repo);
  assert.equal(edges[0].inSet, true);
  assert.equal(edges[0].sites[0].revision, source.revision);
  assert.equal(edges[0].sites[0].line, 3);
  assert.equal(edges[0].sites[0].identity.source, "publisher-manifest");
  assert.deepEqual(
    (({ repo, file, line, revision, text }) => ({ repo, file, line, revision, text }))(edges[0].sites[0].identity.publisher),
    {repo: publisher.repo, file: "go.mod", line: 1, revision: publisher.revision, text: "module " + name},
  );
  assert.equal(run([source]).unmatched[0].declared, name);
  const localOverride = { repo: "org/local-override", checkout: "local-override", revision: checkout(dir,
    "local-override", "module github.com/org/local-override\nrequire " + name + " v2.0.0\nreplace " + name + " => ../local\n") };
  const unresolved = run([localOverride, publisher]);
  assert.equal(unresolved.edges.length, 0);
  assert.equal(unresolved.unmatched[0].evidenceReason, "go-mod-local-override");
  assert.equal(unresolved.unmatched[0].override.target, "../local");
  const ambiguous = run([source, publisher, duplicate]);
  assert.equal(ambiguous.unmatched[0].evidenceReason, "ambiguous-publisher-manifest");
  assert.equal(ambiguous.unmatchedSummary.inventoryCandidates, 1);
  assert.deepEqual(ambiguous.unmatchedSummary.candidates[0].publishers, ["org/duplicate", "org/publisher"]);
  assert.equal(ambiguous.unmatchedSummary.unknownDestination, 0);
  const zero = run([publisher]).unmatchedSummary;
  assert.equal(zero.total, 0);
  assert.deepEqual(zero.byReason, []);
  assert.deepEqual(zero.external, { edges: 0, sites: 0 });
  assert.deepEqual(zero.inventoryNotScanned, { edges: 0, sites: 0 });
  const mapped = run([source, publisher], { schemaVersion: 1, entries: {[name]: {repo: "external/override"}} }).edges[0];
  assert.equal(mapped.to, "external/override");
  assert.equal(mapped.inSet, false);
  assert.equal(mapped.sites[0].identity.source, "operator-map");
  const unavailable = run([source, { repo: "external/override", checkout: "missing" }],
    { schemaVersion: 1, entries: {[name]: { repo: "external/override" }} }).unmatchedSummary;
  assert.deepEqual(unavailable.external, { edges: 0, sites: 0 });
  assert.deepEqual(unavailable.inventoryNotScanned, { edges: 1, sites: 1 });
  assert.equal(run([source, {...publisher, revision: "0".repeat(40)}]).edges.length, 0);
});

test("publisher manifests join only static package names within one ecosystem", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-publisher-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const fixture = (id, files) => {
    checkout(dir, id, "module github.com/org/" + id + "\n");
    const cwd = join(dir, id);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(cwd, file), text);
    execFileSync("git", ["-C", cwd, "add", "."]);
    execFileSync("git", ["-C", cwd, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "manifest"]);
    return { repo: "org/" + id, checkout: id, revision: execFileSync("git", ["-C", cwd, "rev-parse", "HEAD"], {encoding: "utf8"}).trim() };
  };
  const source = fixture("source", {
    "package.json": '{"name":"source","dependencies":{"same-package":"^1.2.0","priv-package":"1.0.0","py-only":"1.0.0","cargo-alias":"1.0.0"}}\n',
    "Cargo.toml": '[package]\nname = "source"\n[dependencies]\nsame-package = "1"\ncargo-alias = { package = "other", version = "1" }\n',
    "pyproject.toml": '[project]\nname = "source"\ndependencies = ["same_package==1.0.0"]\n',
  });
  const repos = [source,
    fixture("npm", {"package.json": '{"name":"same-package"}\n'}),
    fixture("npm-private", {"package.json": '{"name":"priv-package","private":true}\n'}),
    fixture("cargo", {"Cargo.toml": '[package]\nname = "same-package"\n'}),
    fixture("cargo-alias", {"Cargo.toml": '[package]\nname = "cargo-alias"\n'}),
    fixture("python", {"pyproject.toml": '[project]\nname = "same-package"\n'}),
    fixture("py-only", {"pyproject.toml": '[project]\nname = "py-only"\n'}),
    fixture("nested", {"package.json": '{"metadata":{"name":"same-package"}}\n', "Cargo.toml": '[workspace.package]\nname = "same-package"\n'}),
  ];
  const report = scanOrganization({version:1, repositories: repos}, dir).org;
  const edges = report.edges.filter(e => e.from === "org/source");
  assert.deepEqual(edges.map(e => e.to), ["org/cargo", "org/npm", "org/python"]);
  assert.deepEqual(edges.map(e => e.sites[0].identity.publisher.file), ["Cargo.toml", "package.json", "pyproject.toml"]);
  assert.ok(report.unmatched.some(row => row.from === "org/source" && row.declared === "priv-package"));
  assert.ok(report.unmatched.some(row => row.from === "org/source" && row.declared === "py-only"));
});

test("CLI hides non-architecture classes from projection but preserves every witness", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-classes-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  for (const name of ["app", "ts", "node", "optional"]) checkout(dir, name);
  const path = join(dir, "app");
  writeFileSync(join(path, "package.json"), JSON.stringify({
    name: "fixture-app", devDependencies: { typescript: "1" },
    dependencies: { typescript: "2" }, optionalDependencies: { torch: "3" },
    engines: { node: "20" },
  }, null, 2));
  execFileSync("git", ["-C", path, "add", "package.json"]);
  execFileSync("git", ["-C", path, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qm", "manifest"]);
  const inv = join(dir, "inventory.json");
  writeFileSync(inv, JSON.stringify({ version: 1, repositories: [
    { repo: "fixture/app", checkout: "app" }, { repo: "microsoft/typescript", checkout: "ts" },
    { repo: "nodejs/node", checkout: "node" }, { repo: "pytorch/pytorch", checkout: "optional" },
  ] }));
  const cli = new URL("../bin/infra-lens.mjs", import.meta.url).pathname;
  const run = (...flags) => JSON.parse(execFileSync(process.execPath, [cli, "scan-org", "--inventory", inv, ...flags]));
  const baseline = run(), expanded = run("--include-non-architecture");
  assert.deepEqual(baseline.org.edges, expanded.org.edges);
  const typescript = baseline.org.edges.find(edge => edge.to === "microsoft/typescript");
  assert.equal(typescript.dependencyClass, "mixed");
  assert.deepEqual(typescript.sites.map(site => [site.dependencyClass, site.version]), [["build-tool", "1"], ["library", "2"]]);
  assert.deepEqual(baseline.environments.organization.edges.map(edge => edge.dependencyClasses), [["library"]]);
  assert.match(baseline.environments.organization.edges[0].evidence.excerpt, /"2"/);
  assert.equal(expanded.environments.organization.edges.length, 3);
  assert.deepEqual(new Set(expanded.environments.organization.edges.flatMap(edge => edge.dependencyClasses)),
    new Set(["runtime-pin", "library", "build-tool", "optional"]));
  const html = renderStudioHtml(baseline, { compress: false });
  for (const witness of ["build-tool", "runtime-pin", "optional", "package.json"]) assert.ok(html.includes(witness));
  assert.equal((exportMermaid(baseline).match(/-->/g) ?? []).length, 1);
  assert.equal((exportMermaid(expanded).match(/-->/g) ?? []).length, 3);
});
