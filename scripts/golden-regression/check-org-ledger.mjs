import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [fixtureRoot] = process.argv.slice(2);
assert.ok(fixtureRoot && process.argv.length === 3, "Usage: node scripts/golden-regression/check-org-ledger.mjs CHECKOUT_DIRECTORY");
const cli = fileURLToPath(new URL("../../infra-lens/bin/infra-lens.mjs", import.meta.url));
const repos = Object.fromEntries([
  ["etcd", "etcd-io/etcd", "6f9bc385f5872623c51de3ff9f3e88b37c97d809"],
  ["raft", "etcd-io/raft", "2acdff9d79e3242acdf7ed1e9a556e1f7f5024e8"],
  ["bbolt", "etcd-io/bbolt", "b88ce01c3074a4c6c4293e243f5624f255e3ade5"],
  ["gofail", "etcd-io/gofail", "ac72963f141c074f8d845be26dc52b8571a586f4"],
  ["caddy", "caddyserver/caddy", "fb22a26b1a08a2fa3b2526d1852467904ee140f6"],
  ["cobra", "spf13/cobra", "40b5bc1437a564fc795d388b23835e84f54cd1d1"],
  ["pflag", "spf13/pflag", "5ca813443bd2a4d9f46a253ea0407d23b3790713"],
].map(([folder, repo, revision]) => [folder, { repo, revision, checkout: resolve(fixtureRoot, repo) }]));

const countEdges = edges => ({ edges: edges.length, sites: edges.reduce((n, edge) => n + edge.sites.length, 0) });
const containsRepo = (rows, field, repo) => rows.some(row => row[field] === repo);

// Recompute each bucket using only raw rows and the inventory, never the summary.
function audit(org, inventory) {
  const { unmatched, unmatchedSummary: summary, edges } = org;
  assert.equal(summary.version, 1);
  const requested = new Set(inventory.map(({ repo }) => repo));
  const seen = new Set(org.repos.map(({ id }) => id));
  const failures = unmatched.filter(row => row.reason === "scan-failed");
  const names = unmatched.filter(row => row.reason === "unresolved-destination");
  const candidates = unmatched.flatMap((row, index) => {
    if (row.reason !== "unresolved-destination") return [];
    const publishers = [...new Set((row.publishers ?? []).map(p => p.repo).filter(repo => requested.has(repo)))];
    return publishers.length ? [{ index, from: row.from, declared: row.declared, publishers }] : [];
  });
  const reasons = new Map();
  for (const row of unmatched) {
    const key = JSON.stringify([row.reason, row.evidenceReason ?? null]);
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  assert.equal(summary.total, unmatched.length);
  assert.equal(summary.byReason.length, reasons.size);
  for (const { reason, evidenceReason, count } of summary.byReason) {
    const key = JSON.stringify([reason, evidenceReason]);
    assert.equal(count, reasons.get(key));
    reasons.delete(key);
  }
  assert.equal(reasons.size, 0);
  assert.equal(summary.failedScans, failures.length);
  assert.equal(summary.inventoryCandidates, candidates.length);
  assert.equal(summary.unknownDestination, names.length - candidates.length);
  assert.equal(summary.otherRows, unmatched.length - failures.length - names.length);
  assert.deepEqual(summary.candidates, candidates.slice(0, 50));
  assert.equal(summary.omittedCandidates, Math.max(0, candidates.length - 50));
  for (const edge of edges) assert.equal(edge.inSet, seen.has(edge.to));
  assert.deepEqual(summary.external, countEdges(edges.filter(edge => !requested.has(edge.to))));
  assert.deepEqual(summary.inventoryNotScanned, countEdges(edges.filter(edge => requested.has(edge.to) && !seen.has(edge.to))));
}

const work = mkdtempSync(join(tmpdir(), "infra-org-ledger-"));
try {
  function run(label, inventory, missing = []) {
    const location = join(work, label + ".json");
    writeFileSync(location, JSON.stringify({ version: 1, repositories: inventory }));
    const command = flags => {
      const result = spawnSync(process.execPath, [cli, "scan-org", "--inventory", location, ...flags],
        { encoding: "utf8", maxBuffer: 128 * 1024 * 1024, timeout: 120_000 });
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      return result;
    };
    const human = command([]), json = command(["--json"]), ndjson = command(["--ndjson"]);
    assert.equal(json.stderr, "");
    assert.equal(ndjson.stderr, "");
    assert.equal(ndjson.stdout.trim().split("\n").length, 1);
    const org = JSON.parse(human.stdout).org;
    for (const machine of [json, ndjson]) {
      const actual = JSON.parse(machine.stdout).org;
      for (const field of ["unmatched", "unmatchedSummary", "edges"]) assert.deepEqual(actual[field], org[field]);
    }
    const expectedRepos = inventory.filter(x => !missing.includes(x.repo)).map(x => [x.repo, x.revision]).sort();
    assert.deepEqual(org.repos.map(r => [r.id, r.commitSha]).sort(), expectedRepos);
    assert.deepEqual(org.unmatched.filter(row => row.reason === "scan-failed").map(row => row.from).sort(), [...missing].sort());
    audit(org, inventory);
    const summary = org.unmatchedSummary;
    assert.ok(human.stderr.split("\n").includes("infra-lens: unmatched rows: " + org.unmatched.length));
    for (const entry of summary.byReason) {
      assert.ok(human.stderr.split("\n").includes(`  ${entry.reason} / ${entry.evidenceReason ?? "no evidence reason"}: ${entry.count}`));
    }
    return org;
  }

  const etcdAlone = run("etcd-alone", [repos.etcd]);
  const etcdNoGofail = run("etcd-without-gofail", [repos.etcd, repos.raft, repos.bbolt]);
  const etcd = run("etcd-io", [repos.etcd, repos.raft, repos.bbolt, repos.gofail]);
  for (const [from, to, module, sourceFile, sourceLine, omitted] of [
    [repos.etcd, repos.raft, "go.etcd.io/raft/v3", "etcdutl/go.mod", 27, etcdAlone],
    [repos.etcd, repos.bbolt, "go.etcd.io/bbolt", "etcdutl/go.mod", 21, etcdAlone],
    [repos.bbolt, repos.gofail, "go.etcd.io/gofail", "go.mod", 11, etcdNoGofail],
  ]) {
    const matches = row => row.from === from.repo && row.sites.some(site =>
      site.declared === module && site.file === sourceFile && site.line === sourceLine);
    const original = omitted.unmatched.find(row => row.declared === module && matches(row));
    assert.ok(original);
    assert.equal(original.evidenceReason, "no-supported-canonical-identity");
    assert.equal(containsRepo(omitted.edges, "to", to.repo), false);
    assert.equal(etcd.unmatched.some(row => matches(row)), false);
    const joined = etcd.edges.find(edge => edge.to === to.repo && edge.joined && matches(edge));
    assert.ok(joined);
    const site = joined.sites.find(s => s.declared === module && s.file === sourceFile && s.line === sourceLine);
    assert.equal(site.revision, from.revision);
    assert.equal(site.identity.source, "publisher-manifest");
    assert.deepEqual([site.identity.publisher.repo, site.identity.publisher.revision, site.identity.publisher.name],
      [to.repo, to.revision, module]);
  }

  const external = run("caddy-external", [repos.caddy, repos.cobra]);
  const unavailable = run("caddy-pflag-unscanned", [repos.caddy, repos.cobra, {
    ...repos.pflag, checkout: join(work, "absent-checkout"),
  }], [repos.pflag.repo]);
  const caddy = run("caddy-complete", [repos.caddy, repos.cobra, repos.pflag]);
  const pflagEdges = org => org.edges.filter(edge => edge.to === repos.pflag.repo && edge.from === repos.caddy.repo);
  assert.ok(pflagEdges(external).length > 0);
  assert.deepEqual(pflagEdges(external), pflagEdges(unavailable));
  assert.ok(pflagEdges(caddy).every(edge => edge.joined));
  assert.equal(pflagEdges(caddy).length, pflagEdges(external).length);
  assert.equal(external.unmatchedSummary.inventoryNotScanned.edges, 0);
  assert.ok(unavailable.unmatchedSummary.inventoryNotScanned.edges > 0);
  const zero = run("pflag-zero", [repos.pflag]).unmatchedSummary;
  assert.deepEqual(zero, { version: 1, total: 0, byReason: [], failedScans: 0,
    inventoryCandidates: 0, unknownDestination: 0, otherRows: 0, candidates: [], omittedCandidates: 0,
    external: { edges: 0, sites: 0 }, inventoryNotScanned: { edges: 0, sites: 0 } });
  console.log(JSON.stringify({
    scope: "seven pinned repositories; new regression, not the historical 97-checkout corpus",
    inventories: { etcdAlone: etcdAlone.unmatchedSummary, etcdNoGofail: etcdNoGofail.unmatchedSummary,
      etcd: etcd.unmatchedSummary, external: external.unmatchedSummary, unavailable: unavailable.unmatchedSummary,
      caddy: caddy.unmatchedSummary, zero },
  }, null, 2));
} finally {
  rmSync(work, { recursive: true, force: true });
}
