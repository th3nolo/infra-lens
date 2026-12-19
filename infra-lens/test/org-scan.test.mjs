import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { exportMermaid } from "../src/core.mjs";
import { findPath } from "../src/path.mjs";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { scanOrganization } from "../src/org-scan.mjs";

const scannedAt = "2026-12-18T00:00:00.000Z";
const site = line => ({ file: "go.mod", line, text: "github.com/example/dependency v1.0.0" });
const source = revision => ({
  nodes: [
    { id: "fork", repo: "Org/Dep", upstream: "Upstream/Dep" },
    { id: "external", repo: "External/Lib" },
    { id: "undetermined", repo: null },
  ],
  edges: [
    { to: "fork", kind: "manifest", scope: "require", declared: "a", version: "v1.2.3", sites: [site(1)], identity_ok: false, identity: { source: "source", match: "upstream" } },
    { to: "fork", kind: "manifest", scope: "require", declared: "b", version: "v1.3.0", sites: [site(2)], identity: { source: "source", match: "upstream" } },
    { to: "fork", kind: "submodule", declared: "c", path: "modules/dep", revision, sites: [site(3)], identity: { source: "gitmodules" } },
    { to: "external", kind: "manifest", declared: "d", sites: [site(4)], identity: { source: "source" } },
    { to: "undetermined", kind: "manifest", declared: "e", sites: [site(5)] },
    { to: "fork", kind: "submodule", declared: "unpinned", sites: [site(4)], identity: { source: "gitmodules" } },
  ],
});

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
  const appPath = join(dir, "app");
  execFileSync("git", ["-C", appPath, "update-index", "--index-info"],
    { input: `160000 ${pins.dep}\tmodules/dep\n` });
  execFileSync("git", ["-C", appPath, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qm", "add a pinned gitlink"]);
  pins.app = execFileSync("git", ["-C", appPath, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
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
      dependencies: id === "org/app" ? source(pins.dep) : { nodes: [], edges: [] } };
  } });
  assert.deepEqual(report.org.repos.map(row => row.id), ["org/app", "org/dep", "upstream/dep"]);
  assert.ok(report.org.repos.every(row => row.commitSha === pins[row.path] && row.scannedAt === scannedAt));
  const joined = report.org.edges.filter(edge => edge.joined);
  assert.deepEqual(joined.map(edge => [edge.from, edge.to, edge.kind]), [
    ["org/app", "org/dep", "manifest"], ["org/app", "org/dep", "submodule"],
  ]);
  assert.deepEqual(joined[0].sites.map(witness => [witness.line, witness.version, witness.revision]), [
    [1, "v1.2.3", commitSha], [2, "v1.3.0", commitSha],
  ]);
  assert.equal(joined[0].upstream, "upstream/dep");
  assert.deepEqual(joined[0].sites.map(witness => witness.identityVerified), [false, true]);
  assert.equal(report.org.edges.find(edge => edge.to === "external/lib").inSet, false);
  assert.deepEqual(report.org.unmatched.map(row => [row.from, row.reason]), [
    ["org/missing", "scan-failed"], ["org/wrong", "scan-failed"], ["org/app", "unresolved-destination"],
    ["org/app", "unresolved-destination"],
  ]);
  assert.equal(report.org.unmatched.find(row => row.declared === "unpinned").evidenceReason, "submodule-gitlink-unverified");
  assert.deepEqual(joined[1].sites.map(site => site.pin), [pins.dep]);
  const route = findPath(report, { from: "org_repo_0", to: "org_repo_1", view: "organization" });
  assert.equal(route.found, true);
  assert.deepEqual(route.edges[0].evidence, {
    file: "go.mod", line: 2, excerpt: site(2).text,
    revision: commitSha, repo: "org/app", kind: "manifest",
  });
  assert.notEqual(route.edges[0].inferred, true);
  assert.equal(report.org.unmatchedSummary.total, report.org.unmatched.length);
  assert.equal(report.org.unmatchedSummary.failedScans, 2);
  assert.equal(report.org.unmatchedSummary.unknownDestination, 2);
  assert.equal(report.org.unmatchedSummary.inventoryCandidates, 0);
  assert.deepEqual(report.org.unmatchedSummary.external, { edges: 1, sites: 1 });
  const mermaid = exportMermaid(report);
  assert.match(mermaid, /org_repo_0 -->\|"manifest · go.mod:2"\| org_repo_1/);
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

test("only pinned repository-owned npm workspace manifests establish publisher identity", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-workspaces-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  function fixture(name, files, go) {
    checkout(dir, name, go ?? "module github.com/fixture/" + name + "\n");
    const cwd = join(dir, name);
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(join(cwd, file, ".."), { recursive: true });
      writeFileSync(join(cwd, file), body);
    }
    execFileSync("git", ["-C", cwd, "add", "."]);
    execFileSync("git", ["-C", cwd, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "-qm", "manifests"]);
    return { repo: "fixture/" + name, checkout: name,
      revision: execFileSync("git", ["-C", cwd, "rev-parse", "HEAD"], { encoding: "utf8" }).trim() };
  }
  const npm = name => JSON.stringify({ name });
  const unavailable = ["workspace-vendor", "workspace-example", "workspace-deps", "workspace-third-party",
    "workspace-sample", "workspace-extension", "workspace-private", "workspace-excluded"];
  const app = fixture("app", {
    "package.json": JSON.stringify({ name: "fixture-app",
      dependencies: Object.fromEntries(["workspace-live", "workspace-demo", ...unavailable].map(name => [name, "^1.0.0"])) }),
  }, "module github.com/fixture/app\nrequire go.example.org/vendor-copy v1.0.0\n");
  const packages = fixture("packages", {
    "package.json": JSON.stringify({ private: true, workspaces: { packages: ["packages/**", "components/shipped", "packages/vendor/copy", "packages/node_modules/copy"] } }),
    "packages/live/package.json": npm("workspace-live"),
    "packages/vendor/copy/package.json": npm("workspace-vendor"),
    "packages/examples/loose/package.json": npm("workspace-example"),
    "packages/node_modules/copy/package.json": npm("workspace-deps"),
    "packages/third_party/copy/package.json": npm("workspace-third-party"),
    "packages/samples/copy/package.json": npm("workspace-sample"),
    "extensions/loose/package.json": npm("workspace-extension"),
    "components/shipped/package.json": npm("workspace-demo"),
    "packages/private/package.json": JSON.stringify({ name: "workspace-private", private: true }),
    "vendor/copy/go.mod": "module go.example.org/vendor-copy\n",
  });
  const excluded = fixture("excluded", {
    "package.json": JSON.stringify({ private: true, workspaces: ["packages/*", "!packages/excluded"] }),
    "packages/excluded/package.json": npm("workspace-excluded"),
  });
  const inv = join(dir, "inventory.json");
  writeFileSync(inv, JSON.stringify({ version: 1, repositories: [app, packages, excluded] }));
  const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
  const report = JSON.parse(execFileSync(process.execPath, [cli, "scan-org", "--inventory", inv]));
  const edge = report.org.edges.find(row => row.from === app.repo && row.to === packages.repo);
  assert.deepEqual(edge.sites.map(site => site.declared).sort(), ["workspace-demo", "workspace-live"]);
  const rootBlob = execFileSync("git", ["-C", join(dir, "packages"), "rev-parse", "HEAD:package.json"], { encoding: "utf8" }).trim();
  for (const site of edge.sites) {
    const evidence = site.identity.publisher;
    assert.equal(evidence.revision, packages.revision);
    assert.equal(evidence.name, site.declared);
    assert.deepEqual(evidence.workspace, { file: "package.json", blob: rootBlob });
    assert.ok(["components/shipped/package.json", "packages/live/package.json"].includes(evidence.file));
  }
  for (const declared of [...unavailable, "go.example.org/vendor-copy"]) {
    assert.ok(report.org.unmatched.some(row => row.from === app.repo && row.declared === declared
      && row.reason === "unresolved-destination"), declared);
  }
});

test("CLI hides non-architecture classes from projection but preserves every witness", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-classes-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  for (const name of ["app", "ts", "node", "optional"]) checkout(dir, name);
  const path = join(dir, "app");
  writeFileSync(join(path, "package.json"), JSON.stringify({
    name: "fixture-app", devDependencies: { typescript: "1" },
    dependencies: { typescript: "2", "fixture-app": "1" }, optionalDependencies: { torch: "3" },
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
  const pin = baseline.org.edges.find(edge => edge.to === "nodejs/node");
  assert.equal(pin.inSet, true);
  assert.equal(pin.joined, false);
  assert.equal(pin.joinStatus, "identity-unverified");
  assert.equal(pin.sites[0].version, "20");
  assert.equal(pin.sites[0].identityVerified, false);
  const internal = baseline.org.edges.find(edge => edge.from === edge.to);
  assert.equal(internal.from, "fixture/app");
  assert.equal(internal.joinStatus, "self");
  assert.equal(internal.joined, false);
  assert.equal(internal.sites[0].identityVerified, true);
  assert.equal(expanded.environments.organization.edges.length, 2);
  assert.deepEqual(new Set(expanded.environments.organization.edges.flatMap(edge => edge.dependencyClasses)),
    new Set(["library", "build-tool", "optional"]));
  const html = renderStudioHtml(baseline, { compress: false });
  for (const witness of ["build-tool", "runtime-pin", "optional", "package.json"]) assert.ok(html.includes(witness));
  assert.equal((exportMermaid(baseline).match(/-->/g) ?? []).length, 1);
  assert.equal((exportMermaid(expanded).match(/-->/g) ?? []).length, 2);
});

test("CLI gives zero joins for a sole runtime pin or a nested module pointing to its own repository", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-no-joins-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
  const inventory = join(dir, "inventory.json");
  const fixture = (name, files) => {
    checkout(dir, name, "module github.com/team/" + name + "\n");
    if (Object.keys(files).length === 0) return;
    const path = join(dir, name);
    for (const [file, body] of Object.entries(files)) {
      const folder = file.split("/").slice(0, -1).join("/");
      if (folder) mkdirSync(join(path, folder), { recursive: true });
      writeFileSync(join(path, file), body);
    }
    execFileSync("git", ["-C", path, "add", "."]);
    execFileSync("git", ["-C", path, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"]);
  };
  fixture("runtime", { ".nvmrc": "26\n" });
  fixture("node", {});
  fixture("nested", { "nested/go.mod": "module github.com/team/nested/tool\n\nrequire github.com/team/nested v1.2.3\n" });
  for (const [repositories, status, file] of [
    [[{ repo: "team/runtime", checkout: "runtime" }, { repo: "nodejs/node", checkout: "node" }],
      "identity-unverified", ".nvmrc"],
    [[{ repo: "Team/NESTED", checkout: "nested" }], "self", "nested/go.mod"],
  ]) {
    writeFileSync(inventory, JSON.stringify({ version: 1, repositories }));
    const raw = execFileSync(process.execPath, [cli, "scan-org", "--inventory", inventory, "--include-non-architecture"]);
    const spec = JSON.parse(raw);
    assert.equal(spec.org.unmatched.length, 0);
    assert.equal(spec.org.edges.length, 1);
    const [edge] = spec.org.edges;
    assert.equal(edge.inSet, true);
    assert.equal(edge.joined, false);
    assert.equal(edge.joinStatus, status);
    assert.ok(edge.sites.some(site => site.file === file));
    assert.deepEqual(spec.environments.organization.edges, []);
    assert.doesNotMatch(exportMermaid(spec), /-->/);
  }
});

test("ask accepts exact canonical names from the selected scan-org snapshot", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-ask-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const repos = [
    ["team/app", "app", "require (\n github.com/team/bridge v1.0.0\n github.com/team/lib v1.0.0\n)\n"],
    ["team/bridge", "bridge", "require github.com/team/lib v1.0.0\n"],
    ["team/lib", "lib", ""],
    ["other/lib", "fork", ""],
  ].map(([repo, folder, deps]) => ({ repo, checkout: folder,
    revision: checkout(dir, folder, `module github.com/${repo}\n\ngo 1.22\n\n${deps}`) }));
  const cli = new URL("../bin/infra-lens.mjs", import.meta.url);
  const run = (args, input) => execFileSync(process.execPath, [fileURLToPath(cli), ...args], { input, encoding: "utf8" });
  const questions = [
    "Path from team/app to team/lib?",
    "¿Ruta de team/app a team/lib?",
    "¿Qué depende directamente de team/lib?",
    "What does team/app directly depend on?",
    "Path from team/lib to team/app",
    "What directly depends on other/lib?",
    "What directly depends on lib?",
    "What directly depends on TEAM/lib?",
    "What directly depends on missing/lib?",
  ];
  const extra = { repo: "aaa/extra", checkout: "extra",
    revision: checkout(dir, "extra", "module github.com/aaa/extra\n\ngo 1.22\n") };
  const resolvedFrom = [];
  for (const repositories of [repos, [...repos].reverse().concat(extra)]) {
    const inventory = join(dir, "inventory.json");
    const snapshot = join(dir, "snapshot.json");
    writeFileSync(inventory, JSON.stringify({ version: 1, repositories }));
    const raw = run(["scan-org", "--inventory", inventory]);
    writeFileSync(snapshot, raw);
    const { environments: { organization } } = JSON.parse(raw);
    const names = new Map(organization.nodes.map(n => [n.id, n.repo]));
    const requests = questions.map((question, id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call",
      params: { name: "infra_ask", arguments: { question } } })).join("\n") + "\n";
    const results = run(["mcp", "--spec", snapshot, "--experimental-ask"], requests).trim().split("\n")
      .map(line => JSON.parse(JSON.parse(line).result.content[0].text));
    const [path, es, incoming, outgoing, reverse, fork, basename, wrongCase, missing] = results;
    assert.equal(path.outcome, "path-observed");
    resolvedFrom.push(path.plan.args.from);
    assert.deepEqual(path, es);
    assert.deepEqual(path.rows[0].nodes.map(id => names.get(id)), ["team/app", "team/lib"]);
    assert.deepEqual(path.rows[0].edges.map(e => [e.evidence.repo, e.evidence.line, e.evidence.revision]),
      [["team/app", 7, repos[0].revision]]);
    assert.deepEqual(incoming.rows.map(r => [names.get(r.id), r.evidence.line]).sort(), [["team/app", 7], ["team/bridge", 5]]);
    assert.deepEqual(outgoing.rows.map(r => names.get(r.id)).sort(), ["team/bridge", "team/lib"]);
    assert.equal(reverse.outcome, "no-path-observed");
    assert.equal(fork.outcome, "no-direct-neighbor-observed");
    assert.ok([basename, wrongCase, missing].every(r => r.code === "unknown-node"));
    const byId = `path from ${path.plan.args.from} to ${path.plan.args.to}`;
    for (const [question, expected] of [...questions.map((q, i) => [q, results[i]]), [byId, path]]) {
      assert.deepEqual(JSON.parse(run(["ask", "--spec", snapshot, "--question", question])), expected);
    }
  }
  assert.notEqual(resolvedFrom[0], resolvedFrom[1], "the added checkout must shift the positional IDs");
});

test("a root manifest witnesses the repo edge before nested manifests without losing any declaration", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-org-citations-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  checkout(dir, "app", "module github.com/org/app\n\ngo 1.22\n\nrequire github.com/org/dep v1.0.0\n");
  checkout(dir, "dep", "module github.com/org/dep\n\ngo 1.22\n");
  checkout(dir, "nested-only", "module github.com/org/nested-only\n\ngo 1.22\n");
  mkdirSync(join(dir, "app", "benchmarks"));
  writeFileSync(join(dir, "app", "benchmarks", "go.mod"), "module github.com/org/app/benchmarks\n\ngo 1.22\n\nrequire (\n github.com/org/dep v1.1.0\n github.com/org/nested-only v1.0.0\n)\n");
  const git = (...args) => execFileSync("git", ["-C", join(dir, "app"), ...args], { encoding: "utf8" }).trim();
  git("add", "benchmarks/go.mod");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "benchmarks");
  const inventory = { version: 1, repositories: [
    { repo: "org/app", checkout: "app", revision: git("rev-parse", "HEAD") },
    { repo: "org/dep", checkout: "dep" },
    { repo: "org/nested-only", checkout: "nested-only" },
  ] };
  for (const includeNonArchitecture of [false, true]) {
    const report = scanOrganization(inventory, dir, { includeNonArchitecture });
    const { nodes, edges } = report.environments.organization;
    const edgeTo = repo => edges.find(e => e.to === nodes.find(n => n.repo === repo).id);
    const edge = edgeTo("org/dep");
    assert.equal(edge.evidence.file, "go.mod");
    assert.equal(edge.evidence.line, 5);
    assert.match(edge.label, / · go\.mod:5$/);
    assert.equal(edgeTo("org/nested-only").evidence.file, "benchmarks/go.mod");
    const raw = report.org.edges.find(e => e.from === "org/app" && e.to === "org/dep");
    assert.deepEqual(raw.sites.map(s => [s.file, s.version]).sort(), [
      ["benchmarks/go.mod", "v1.1.0"], ["go.mod", "v1.0.0"],
    ]);
    assert.equal(findPath(report, { from: edge.from, to: edge.to, view: "organization" }).edges[0].evidence.line, 5);
  }
});

test("GCC import provenance follows the recorded commit, not equal bytes or a live edge", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-gcc-import-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const git = (repo, ...args) => execFileSync("git", ["-C", join(dir, repo), ...args], { encoding: "utf8" }).trim();
  const put = (repo, file, contents) => {
    const path = join(dir, repo, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  };
  const commit = (repo, name) => {
    git(repo, "add", ".");
    git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", name);
    return git(repo, "rev-parse", "HEAD");
  };
  const sourcePath = "libsanitizer/asan/asan_rtl.cpp";
  const targetPath = "compiler-rt/lib/asan/asan_rtl.cpp";
  const code = "// byte-identical fixture\n";
  checkout(dir, "llvm", "module example.invalid/llvm\n");
  put("llvm", targetPath, code);
  const parent = commit("llvm", "parent with matching bytes");
  put("llvm", "README", "Unrelated upstream change\n");
  const upstream = commit("llvm", "recorded import");
  assert.equal(git("llvm", "rev-parse", parent + ":" + targetPath), git("llvm", "rev-parse", upstream + ":" + targetPath));
  put("llvm", targetPath, "// later changed bytes\n");
  const later = commit("llvm", "later revision");
  checkout(dir, "gcc", "module example.invalid/gcc\n");
  put("gcc", sourcePath, code);
  put("gcc", "libsanitizer/README.gcc", "Imported sources:\nhttps://github.com/llvm/llvm-project in the following directories:\n  compiler-rt/lib/asan\n");
  put("gcc", "libsanitizer/MERGE", upstream + "\n");
  const gcc = commit("gcc", "record exact import");
  const inventory = join(dir, "inventory.json");
  const snapshot = join(dir, "snapshot.json");
  const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
  const run = (args, input) => execFileSync(process.execPath, [cli, ...args], { input, encoding: "utf8" });
  const scan = (rev, sourceRevision = gcc, { sparse = false } = {}) => {
    if (rev) git("llvm", "checkout", "--quiet", "--detach", rev);
    const repositories = [{ repo: "gcc-mirror/gcc", checkout: "gcc", revision: sourceRevision }];
    if (rev) repositories.push({ repo: "llvm/llvm-project", checkout: "llvm", revision: rev });
    writeFileSync(inventory, JSON.stringify({ version: 1, repositories }));
    const raw = run(["scan-org", "--inventory", inventory, "--json"]);
    writeFileSync(snapshot, raw);
    const spec = JSON.parse(raw);
    assert.deepEqual(spec.org.edges, []);
    assert.deepEqual(spec.environments.organization.edges, []);
    if (sparse) {
      assert(!spec.org.repos.some(repo => repo.id === "llvm/llvm-project"));
      assert(spec.org.unmatched.some(row => row.from === "llvm/llvm-project" && row.reason === "scan-failed"));
    }
    const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read",
      params: { uri: "infra://organization-dependencies/vendoring-provenance.json" } }) + "\n";
    const response = JSON.parse(run(["mcp", "--spec", snapshot], request));
    assert.deepEqual(JSON.parse(response.result.contents[0].text), spec.org.vendoringProvenance);
    return spec.org.vendoringProvenance;
  };
  const [positive] = scan(upstream);
  assert.equal(positive.from, "gcc-mirror/gcc");
  assert.equal(positive.to, "llvm/llvm-project");
  assert.equal(positive.toPath, "compiler-rt");
  assert.equal(positive.contentWitness.status, "matching-blob");
  assert.equal(positive.contentWitness.source.blob, positive.contentWitness.upstream.blob);
  assert.deepEqual(positive.sites.map(s => [s.file, s.line, s.revision]), [
    ["libsanitizer/README.gcc", 2, gcc], ["libsanitizer/README.gcc", 3, gcc], ["libsanitizer/MERGE", 1, gcc],
  ]);
  for (const wrong of [parent, later]) {
    const [negative] = scan(wrong);
    assert.equal(negative.upstreamRevision, upstream);
    assert.deepEqual(negative.contentWitness, { status: "revision-mismatch", observedUpstreamRevision: wrong });
  }
  assert.deepEqual(scan(null)[0].contentWitness, { status: "upstream-not-scanned" });
  git("llvm", "checkout", "--quiet", "--detach", upstream);
  git("llvm", "sparse-checkout", "set", "--no-cone", "/compiler-rt/");
  assert.equal(scan(upstream, gcc, { sparse: true })[0].contentWitness.status, "matching-blob");
  git("llvm", "sparse-checkout", "disable");
  put("gcc", sourcePath, "// locally changed since the import\n");
  const modified = commit("gcc", "local modifications");
  assert.equal(scan(upstream, modified)[0].contentWitness.status, "different-blob");
  git("gcc", "rm", sourcePath);
  const absent = commit("gcc", "remove witness file");
  assert.equal(scan(upstream, absent)[0].contentWitness.status, "blob-unavailable");
  put("gcc", "libsanitizer/MERGE", upstream.slice(0, 7) + "\n");
  assert.deepEqual(scan(upstream, commit("gcc", "malformed abbreviated pin")), []);
  git("gcc", "rm", "libsanitizer/MERGE");
  assert.deepEqual(scan(upstream, commit("gcc", "no import pin")), []);
});
