import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../infra-lens/bin/infra-lens.mjs", import.meta.url));
const [cache, caseFile, ...extra] = process.argv.slice(2);
assert.ok(cache && extra.length === 0, "Usage: node scripts/ask-holdout/check.mjs CHECKOUT_ROOT [CASE_FILE]");
const corpus = JSON.parse(readFileSync(caseFile ? resolve(caseFile) : new URL("cases.json", import.meta.url), "utf8"));
assert.equal(corpus.version, 1);
const root = resolve(cache);
const folder = repo => join(root, repo.replace("/", "__"));
const opts = { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 };
const git = (dir, ...args) => execFileSync("git", ["--no-replace-objects", "-C", dir, ...args], {
  ...opts, env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
}).trimEnd();
const invoke = (args, input) => execFileSync(process.execPath, [cli, ...args], { ...opts, input });
const work = mkdtempSync(join(tmpdir(), "infra-ask-holdout-"));
const results = [];
try {
  for (const family of corpus.families) {
    const manifest = new Map();
    for (const { repo, revision, file, blob } of family.repos) {
      const checkout = folder(repo);
      assert.equal(git(checkout, "rev-parse", "HEAD"), revision, repo);
      assert.equal(git(checkout, "rev-parse", revision + ":" + file), blob, repo);
      manifest.set(repo, { revision, file, lines: git(checkout, "cat-file", "blob", blob).split(/\r?\n/) });
    }
    const expected = new Map();
    for (const [from, to, line, excerpt] of family.edges) {
      const m = manifest.get(from);
      assert.equal(m.lines[line - 1].trim(), excerpt, from);
      expected.set(from + " " + to, { repo: from, file: m.file, line, revision: m.revision, excerpt });
    }
    const inventory = join(work, "inventory.json"), saved = join(work, "snapshot.json");
    writeFileSync(inventory, JSON.stringify({ version: 1, repositories: family.repos.map(({ repo, revision }) =>
      ({ repo, checkout: folder(repo), revision })) }));
    const snapshotText = invoke(["scan-org", "--inventory", inventory, "--json"]);
    writeFileSync(saved, snapshotText);
    const snapshot = JSON.parse(snapshotText);
    assert.deepEqual(snapshot.org.repos.map(r => [r.id, r.commitSha]).sort(),
      family.repos.map(r => [r.repo, r.revision]).sort());
    for (const [from, to, file, blob, line, excerpt] of family.ledgerSites ?? []) {
      const { revision } = manifest.get(from);
      const checkout = folder(from);
      assert.equal(git(checkout, "rev-parse", revision + ":" + file), blob);
      assert.equal(git(checkout, "cat-file", "blob", blob).split(/\r?\n/)[line - 1].trim(), excerpt);
      assert.ok(snapshot.org.edges.find(edge => edge.from === from && edge.to === to && edge.inSet)
        ?.sites.some(site => site.file === file && site.line === line && site.revision === revision && site.text.trim() === excerpt));
    }
    const view = snapshot.environments.organization;
    const names = new Map(view.nodes.map(n => [n.id, n.repo]));
    const req = family.cases.map(([, question], id) => ({ jsonrpc: "2.0", id, method: "tools/call",
      params: { name: "infra_ask", arguments: { question } } }));
    const wire = req.map(v => JSON.stringify(v)).join("\n") + "\n";
    const replies = invoke(["mcp", "--spec", saved, "--experimental-ask"], wire).trim().split("\n").map(v => JSON.parse(v));
    assert.equal(replies.length, family.cases.length);
    for (const [i, [kind, question, order]] of family.cases.entries()) {
      try {
        const r = JSON.parse(invoke(["ask", "--spec", saved, "--question", question]));
        assert.equal(replies[i].id, i);
        assert.equal(replies[i].result.isError ?? false, false);
        assert.deepEqual(r, JSON.parse(replies[i].result.content[0].text));
        const cite = (from, to, actual) => {
          const witness = expected.get(names.get(from) + " " + names.get(to));
          assert.ok(witness, "unexpected direction or dependency");
          assert.deepEqual({ repo: actual.repo, file: actual.file, line: actual.line,
            revision: actual.revision, excerpt: actual.excerpt?.trim() }, witness);
        };
        if (kind === "path" || kind === "no-path" || kind === "incoming" || kind === "outgoing") {
          assert.equal(r.answered, true);
          assert.equal(r.runtimeVerified, false);
          assert.ok(r.citations.length);
          for (const c of r.citations) {
            assert.equal(c.view, "organization");
            assert.ok(c.fields.length);
            if (c.nodeId !== undefined) assert.ok(names.has(c.nodeId));
            if (c.edgeIndex !== undefined) {
              const edge = view.edges[c.edgeIndex];
              assert.equal(edge.from, c.from);
              assert.equal(edge.to, c.to);
            }
            if (c.edge !== undefined) assert.ok(view.edges.some(e => e.from === c.edge.from && e.to === c.edge.to));
          }
          if (kind === "path" || kind === "no-path") {
            assert.equal(r.plan.tool, "infra_path");
            assert.deepEqual([r.plan.args.from, r.plan.args.to].map(id => names.get(id)), [order[0], order.at(-1)]);
            if (kind === "path") {
              assert.equal(r.outcome, "path-observed");
              assert.equal(r.rows.length, 1);
              assert.deepEqual(r.rows[0].nodes.map(id => names.get(id)), order);
              assert.equal(r.rows[0].hopCount, order.length - 1);
              for (const edge of r.rows[0].edges) {
                assert.notEqual(edge.inferred, true);
                cite(edge.from, edge.to, edge.evidence);
              }
            } else {
              assert.equal(r.outcome, "no-path-observed");
              assert.deepEqual(r.rows, []);
            }
          } else {
            assert.equal(r.outcome, "direct-neighbors-recorded");
            assert.equal(r.plan.tool, "infra_blast_radius");
            assert.equal(r.plan.projection, kind);
            assert.equal(names.get(r.plan.args.nodeId), order[0]);
            assert.deepEqual(r.rows.map(x => names.get(x.id)).sort(), order.slice(1).sort());
            for (const row of r.rows) {
              assert.equal(row.direction, kind);
              assert.equal(row.hop, 1);
              assert.equal(row.inferred, false);
              cite(row.edge.from, row.edge.to, row.evidence);
            }
          }
        } else {
          assert.equal(r.answered, false);
          assert.equal(r.code, kind);
          assert.equal(r.rows, undefined);
        }
        results.push({ family: family.id, question, kind, passed: true });
      } catch (e) {
        results.push({ family: family.id, question, kind, passed: false, failure: e.message });
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify({ frozenAgainst: corpus.baseline, passed: results.filter(r => r.passed).length,
  total: results.length, results }, null, 2));
if (results.some(r => !r.passed)) process.exitCode = 1;
