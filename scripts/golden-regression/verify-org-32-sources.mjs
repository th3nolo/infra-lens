// Verify the frozen source witnesses on pinned Git objects without calling the scanner.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateMembership } from './org-membership.mjs';

const [root] = process.argv.slice(2);
assert.ok(root, 'Usage: node scripts/golden-regression/verify-org-32-sources.mjs CLONES');
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const corpus = read('./org-32-reconstructed-v1.json');
const membership = read('./org-32-reconstructed-v1.membership.json');
const expectedNegativeBlobs = {
  'microsoft/TypeScript': 'be91339c05551e419b595c86f9566813647a8778',
  'plotly/plotly.js': '262187a2c9c3a946bb8ccdf311135d591d90a69c',
  'vercel/next.js': 'ee4c191227980292da43163a795704d29c85ad12',
  'etcd-io/etcd': 'd8211ee60b946e24dd77945f7d98d11d3408de4c',
  'cockroachdb/cockroach': '314273c7bdd969999fff36de5b06eb440c15db26',
  'pingcap/tidb': '6847a707959b732479a75ce661383a952ccff8a3',
};
const options = { encoding: 'utf8', timeout: 30_000, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } };
const git = (repo, ...args) => execFileSync('git', ['--no-replace-objects', '-C', resolve(root, repo), ...args], options);
validateMembership(corpus, membership);
const pins = new Map(corpus.repositories.map(r => [r.repo, r.revision]));
for (const [repo, revision] of pins) assert.equal(git(repo, 'rev-parse', 'HEAD').trim(), revision, repo);
const checked = [];
for (const row of corpus.relations.filter(r => !r.pending)) {
  const ref = pins.get(row.from) + ':' + row.file;
  const blob = git(row.from, 'rev-parse', ref).trim();
  const line = git(row.from, 'cat-file', 'blob', blob).split(/\r?\n/)[row.line - 1];
  assert.ok(line?.includes(row.text), row.id + ': pinned source literal differs');
  checked.push({ id: row.id, blob, line: row.line });
}
const negativeAnchors = corpus.negatives.map(r => {
  const blob = git(r.from, 'rev-parse', pins.get(r.from) + ':' + r.file).trim();
  assert.equal(blob, expectedNegativeBlobs[r.from], r.id + ': reviewed manifest changed');
  assert.ok(git(r.from, 'cat-file', 'blob', blob).trim(), r.id + ': empty reviewed manifest');
  return { id: r.id, blob, file: r.file };
});
console.log(JSON.stringify({ scope: 'source witness check, not scanner acceptance or global absence', pinnedRepositories: pins.size, checked, negativeAnchors }, null, 2));
