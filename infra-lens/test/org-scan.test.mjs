import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exportMermaid } from "../src/core.mjs";
import { findPath } from "../src/path.mjs";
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
    { to: "fork", kind: "manifest", declared: "a", version: "v1.2.3", sites: [site(1)], identity: { match: "upstream" } },
    { to: "fork", kind: "manifest", declared: "b", version: "v1.3.0", sites: [site(2)], identity: { match: "upstream" } },
    { to: "fork", kind: "submodule", declared: "c", sites: [site(3)] },
    { to: "external", kind: "manifest", declared: "d", sites: [site(4)] },
    { to: "undetermined", kind: "manifest", declared: "e", sites: [site(5)] },
  ],
};

function checkout(root, name) {
  const path = join(root, name);
  mkdirSync(path);
  execFileSync("git", ["init", "-q", path]);
  writeFileSync(join(path, "go.mod"), Array(5).fill(site(1).text).join("\n") + "\n");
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
