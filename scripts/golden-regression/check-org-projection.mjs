import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [fixtureRoot] = process.argv.slice(2);
const chrome = process.env.CHROME_BIN;
assert.ok(fixtureRoot && chrome, "Usage: CHROME_BIN=/path/to/headless-chromium node scripts/golden-regression/check-org-projection.mjs FIXTURE_ROOT");
const cli = fileURLToPath(new URL("../../infra-lens/bin/infra-lens.mjs", import.meta.url));
const corpus = JSON.parse(readFileSync(new URL("./org-projection-v1.json", import.meta.url), "utf8"));
const repos = Object.fromEntries(corpus.repositories.map(row => [row.repo, { ...row, checkout: resolve(fixtureRoot, row.checkout) }]));
const expected = [
  ["git/git", "cr-marcstevens/sha1collisiondetection", "source", ".gitmodules", 2, "path = sha1collisiondetection", undefined],
  ["sindresorhus/execa", "sindresorhus/is-stream", "library", "package.json", 55, '"is-stream": "^4.0.1"', "dependencies"],
  ["sindresorhus/execa", "microsoft/typescript", "build-tool", "package.json", 75, '"typescript": "^6.0.3"', "devDependencies"],
  ["sindresorhus/execa", "nodejs/node", "runtime-pin", "package.json", 16, '"node": ">=22"', "engines"],
];
const run = (bin, args) => execFileSync(bin, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 120_000 });
const lens = (...args) => run(process.execPath, [cli, ...args]);
const git = (repo, ...args) => run("git", ["-C", repos[repo].checkout, ...args]);
const arch = new Set(["library", "source"]);
const key = (from, to) => from + " → " + to;
const output = mkdtempSync(join(tmpdir(), "infra-org-projection-"));
try {
  const scan = (name, repositories, ...flags) => {
    const inventory = join(output, name + "-inventory.json");
    const spec = join(output, name + ".json");
    writeFileSync(inventory, JSON.stringify({ ...corpus, repositories }));
    lens("scan-org", "--inventory", inventory, "--out", spec, ...flags);
    const result = JSON.parse(readFileSync(spec, "utf8"));
    assert.deepEqual(result.org.repos.map(r => [r.id, r.commitSha]).sort(),
      repositories.map(r => [r.repo, r.revision]).sort(), "Every expected checkout must be scanned at its pinned commit");
    return { file: spec, ...result };
  };
  const all = Object.values(repos);
  const base = scan("default", all);
  const expanded = scan("expanded", all, "--include-non-architecture");
  assert.deepEqual(base.org.edges, expanded.org.edges);
  assert.deepEqual(base.org.unmatched, expanded.org.unmatched);
  for (const [from, to, cls, file, line, literal, scope] of expected) {
    const edge = base.org.edges.find(e => e.from === from && e.to === to && e.dependencyClass === cls);
    assert.ok(edge?.inSet, key(from, to) + " must retain inventory membership and classification");
    assert.equal(edge.joined, cls !== "runtime-pin");
    if (cls === "runtime-pin") assert.equal(edge.joinStatus, "identity-unverified");
    const site = edge.sites.find(s => s.file === file && s.line === line);
    assert.equal(site?.dependencyClass, cls);
    assert.equal(site?.scope, scope);
    assert.equal(site?.revision, repos[from].revision);
    const raw = git(from, "show", site.revision + ":" + file).split(/\r?\n/)[line - 1];
    assert.ok(raw.includes(literal));
    assert.equal(site.text, raw);
  }
  const gitlink = git("git/git", "ls-tree", repos["git/git"].revision, "--", "sha1collisiondetection");
  const gitlinkPin = repos["cr-marcstevens/sha1collisiondetection"].revision;
  assert.match(gitlink, new RegExp("^160000 commit " + gitlinkPin + "\\s"));
  assert.ok(base.org.edges.find(e => e.kind === "submodule" && e.from === "git/git")?.sites.every(site => site.pin === gitlinkPin));

  function assertRender(spec, wanted, name) {
    const graph = spec.environments.organization;
    const names = new Map(graph.nodes.map(n => [n.id, n.repo]));
    const pairs = edges => edges.map(([a, b]) => key(names.get(a), names.get(b))).sort();
    const normalized = wanted.map(e => key(e.from, e.to)).sort();
    assert.deepEqual(pairs(graph.edges.map(e => [e.from, e.to])), normalized);
    const mermaid = lens("export-mermaid", "--spec", spec.file);
    const arrows = [...mermaid.matchAll(/^\s*(org_repo_\d+)\s+-->.*?\s+(org_repo_\d+)\s*$/gm)];
    assert.deepEqual(pairs(arrows.map(m => [m[1], m[2]])), normalized);
    const html = join(output, name + ".html");
    lens("build-ui", "--spec", spec.file, "--out", html);
    const dom = run(chrome, ["--headless", "--no-sandbox", "--no-first-run", "--disable-background-networking",
      "--disable-extensions", "--disable-gpu", "--dump-dom", pathToFileURL(html).href + "#tab=topology"]);
    const body = dom.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    const rendered = [...body.matchAll(/<g class="edge-group[^"]*" data-from="([^"]+)" data-to="([^"]+)"/g)];
    assert.deepEqual(pairs(rendered.map(m => [m[1], m[2]])), normalized);
    assert.match(body, /<section id="org-dependency-evidence"/);
    assert.match(body, /<summary>Joined \(4\)<\/summary>/);
    assert.match(body, /<summary>Internal declarations \(2\)<\/summary>/);
    assert.match(body, /<summary>Unverified identity \(3\)<\/summary>/);
    for (const [, , cls, file, line] of expected) {
      assert.match(body, new RegExp("<code>" + file.replace(".", "\\.") + ":" + line + " @ [^<]* · " + cls));
    }
  }
  const joined = base.org.edges.filter(e => e.joined);
  const architectural = joined.filter(e => e.dependencyClasses.some(cls => arch.has(cls)));
  assert.deepEqual(architectural.map(e => e.dependencyClass).sort(), ["library", "source"]);
  assert.equal(joined.length, 4);
  assert.equal(joined.filter(e => e.dependencyClass === "build-tool").length, 2);
  const observedPins = base.org.edges.filter(e => e.inSet && e.dependencyClass === "runtime-pin");
  assert.equal(observedPins.length, 4);
  assert.ok(observedPins.every(e => !e.joined && e.sites.every(site => !site.identityVerified)));
  assert.equal(base.org.edges.filter(e => e.joinStatus === "identity-unverified").length, 3);
  assert.deepEqual(base.org.edges.filter(e => e.joinStatus === "self").map(e => e.from),
    ["microsoft/typescript", "nodejs/node"]);
  assert.ok(base.org.edges.filter(e => e.joinStatus === "self").every(e => !e.joined && e.from === e.to));
  assertRender(base, architectural, "default");
  assertRender(expanded, joined, "expanded");
  const partial = scan("external", all.filter(r => !["nodejs/node", "microsoft/typescript"].includes(r.repo)), "--include-non-architecture");
  assert.equal(partial.environments.organization.edges.length, 2);
  for (const to of ["nodejs/node", "microsoft/typescript"]) {
    assert.equal(partial.org.edges.find(e => e.from === "sindresorhus/execa" && e.to === to)?.inSet, false);
    assert.ok(partial.org.edges.some(e => e.to === to));
  }
  console.log("org-projection-v1: 6/6 exact repos; CLI, Mermaid and Studio 2 default / 4 opt-in; ledger retains 2 self edges and 3 other unverified pins; out-of-inventory pins stay external");
} finally {
  rmSync(output, { recursive: true, force: true });
}
