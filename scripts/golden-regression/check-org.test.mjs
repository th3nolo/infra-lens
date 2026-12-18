import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkOrg, validateCorpus } from './check-org.mjs';

const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'org-accept-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checkout = join(dir, 'demo', 'service');
  const put = (path, text) => {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), text);
  };
  put('go.mod', 'module example.org/demo\n\nrequire github.com/upstream/module v1.2.3\n');
  put('vendor/other/source.txt', 'present\n');
  git(checkout, 'init', '-q');
  git(checkout, 'add', '.');
  git(checkout, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  const revision = git(checkout, 'rev-parse', 'HEAD');
  const target = join(dir, 'other', 'absent');
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'go.mod'), 'module github.com/other/absent\n');
  git(target, 'init', '-q');
  git(target, 'add', '.');
  git(target, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  const targetPin = git(target, 'rev-parse', 'HEAD');
  const corpus = {
    version: 1,
    repositories: [{ repo: 'demo/service', revision }, { repo: 'demo/pending', revision }, { repo: 'other/absent', revision: targetPin }],
    relations: [
      { id: 'declared', from: 'demo/service', to: 'upstream/module', kind: 'manifest',
        file: 'go.mod', line: 3, text: 'github.com/upstream/module', version: 'v1.2.3' },
      { id: 'pending', from: 'demo/pending', to: 'upstream/deferred', pending: 'checkout too large' },
    ],
    negatives: [{ id: 'absent', from: 'demo/service', to: 'other/absent', kind: 'manifest' }],
  };
  const manifest = {
    from: 'demo/service', to: 'upstream/module', kind: 'manifest',
    sites: [{ file: 'go.mod', line: 3, revision, version: 'v1.2.3', text: 'require github.com/upstream/module v1.2.3' }],
  };
  const vendored = {
    from: 'demo/service', to: 'other/extra', kind: 'vendored',
    sites: [{ file: 'vendor/other/', text: 'vendor/other/', revision, line: null }],
  };
  const org = { repos: [{ id: 'demo/service', commitSha: revision, observedManifests: ['go.mod'] },
    { id: 'other/absent', commitSha: targetPin, observedManifests: ['go.mod'] }], edges: [manifest, vendored] };
  const checkouts = new Map([['demo/service', checkout], ['other/absent', target]]);
  return { dir, checkout, corpus, org, checkouts };
}
test('score actual pinned evidence and report pending and extra rows separately', (t) => {
  const { corpus, org, checkouts } = fixture(t);
  const report = checkOrg(corpus, org, checkouts);
  assert.equal(report.passed, true);
  assert.deepEqual(report.summary, { measurable: 1, detected: 1, pending: 1, negatives: 1, negativeHits: 0, invalidEvidence: 0, extraEdges: 1 });
  assert.equal(report.relations[0].match, 'exact');
  assert.equal(report.relations[0].evidence.line, 3);
});
test('a wrong citation, stale revision or path escape fails, even for extra edges', (t) => {
  const { corpus, org, checkouts } = fixture(t);
  for (const mutant of [{ line: 2 }, { revision: '0'.repeat(40) }, { file: '../go.mod' }, { text: 'wrong' }]) {
    const copy = structuredClone(org);
    Object.assign(copy.edges[0].sites[0], mutant);
    const report = checkOrg(corpus, copy, checkouts);
    assert.equal(report.passed, false);
    assert.equal(report.summary.invalidEvidence, 1);
    assert.equal(report.relations[0].status, 'missed');
  }
  org.edges[1].sites[0].file = 'vendor/no-such-folder/';
  assert.equal(checkOrg(corpus, org, checkouts).summary.invalidEvidence, 1);
});
test('an unscanned negative is not considered a pass and a negative match fails', (t) => {
  const { corpus, org, checkouts } = fixture(t);
  corpus.negatives[0].from = 'demo/pending';
  assert.deepEqual(checkOrg(corpus, org, checkouts).unscanned, ['demo/pending']);
  assert.equal(checkOrg(corpus, org, checkouts).passed, false);
  corpus.negatives[0].from = 'demo/service';
  corpus.negatives[0].to = 'other/extra';
  corpus.negatives[0].kind = 'vendored';
  assert.equal(checkOrg(corpus, org, checkouts).summary.negativeHits, 1);
  assert.equal(checkOrg(corpus, org, checkouts).passed, false);
});
test('upstream matching is permitted only where declared by corpus', (t) => {
  const { corpus, org, checkouts } = fixture(t);
  org.edges[0].to = 'fork/module';
  org.edges[0].sites[0].identity = { upstream: 'upstream/module' };
  assert.equal(checkOrg(corpus, org, checkouts).passed, false);
  corpus.relations[0].match = 'upstream';
  assert.equal(checkOrg(corpus, org, checkouts).relations[0].match, 'upstream');
});
test('CLI reports unavailable checkouts as failures in both formats', (t) => {
  const { dir, corpus } = fixture(t);
  corpus.repositories[0].revision = '0'.repeat(40);
  const input = join(dir, 'corpus.json');
  const output = join(dir, 'report');
  writeFileSync(input, JSON.stringify(corpus));
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, input, dir, output], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(readFileSync(output + '.json')).passed, false);
  assert.match(readFileSync(output + '.md', 'utf8'), /\*\*FAIL\*\*.*0\/1 measurable/);
});
test('reject duplicate case IDs and empty measurable sets', (t) => {
  const { corpus } = fixture(t);
  corpus.negatives[0].id = corpus.relations[0].id;
  assert.throws(() => validateCorpus(corpus), /duplicate/);
  corpus.relations = [];
  assert.throws(() => validateCorpus(corpus), /nonempty/);
});

test('a pinned positive requires both endpoints and an actual in-set edge', (t) => {
  const { dir, corpus, org, checkouts } = fixture(t);
  const target = join(dir, 'upstream', 'module');
  mkdirSync(target, { recursive: true });
  git(target, 'init', '-q');
  git(target, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'publisher fixture');
  const revision = git(target, 'rev-parse', 'HEAD');
  corpus.repositories.push({ repo: 'upstream/module', revision });
  checkouts.set('upstream/module', target);
  const baseline = structuredClone(org);
  baseline.repos.push({ id: 'upstream/module', commitSha: revision });
  baseline.edges[0].inSet = true;
  assert.equal(checkOrg(corpus, baseline, checkouts).passed, true);
  for (const mutate of [
    (graph) => { graph.repos.pop(); graph.edges[0].inSet = false; },
    (graph) => { graph.repos.pop(); },
    (graph) => { graph.repos.find(repo => repo.id === 'upstream/module').commitSha = '0'.repeat(40); },
    (graph) => { graph.unmatched = [{ from: 'upstream/module', reason: 'scan-failed' }]; },
    (graph) => { graph.edges[0].inSet = false; },
  ]) {
    const broken = structuredClone(baseline);
    mutate(broken);
    const report = checkOrg(corpus, broken, checkouts);
    assert.equal(report.passed, false);
    assert.equal(report.relations[0].status, 'missed');
  }
});

test('a corpus-listed negative target with no verified scan is not clear', (t) => {
  const { corpus, org, checkouts } = fixture(t);
  corpus.negatives[0].to = 'demo/pending';
  const report = checkOrg(corpus, org, checkouts);
  assert.equal(report.passed, false);
  assert.equal(report.negatives[0].status, 'not evaluated');
  assert.deepEqual(report.unscanned, ['demo/pending']);
});

test('publisher-backed edges need verified consumer and publisher citations', (t) => {
  const { dir, corpus, org, checkouts } = fixture(t);
  const target = join(dir, 'upstream', 'module');
  mkdirSync(target, { recursive: true });
  const text = 'module github.com/upstream/module';
  writeFileSync(join(target, 'go.mod'), text + '\n');
  git(target, 'init', '-q');
  git(target, 'add', 'go.mod');
  git(target, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'publisher fixture');
  const revision = git(target, 'rev-parse', 'HEAD');
  const blob = git(target, 'rev-parse', 'HEAD:go.mod');
  corpus.repositories.push({ repo: 'upstream/module', revision });
  checkouts.set('upstream/module', target);
  org.repos.push({ id: 'upstream/module', commitSha: revision });
  org.edges[0].inSet = true;
  const publisher = { repo: 'upstream/module', file: 'go.mod', line: 1, text, revision, blob };
  org.edges[0].sites[0].identity = { source: 'publisher-manifest', publisher };
  assert.equal(checkOrg(corpus, org, checkouts).passed, true);
  for (const change of [{ line: 2 }, { blob: '0'.repeat(40) }, { repo: 'another/repository' }]) {
    Object.assign(publisher, { repo: 'upstream/module', line: 1, blob }, change);
    const report = checkOrg(corpus, org, checkouts);
    assert.equal(report.passed, false);
    assert.match(report.invalidEvidence[0].reason, /publisher citation/);
  }
});

test('reference-only repositories are explicit, pinned and cannot affect measured rows', t => {
  const { dir, corpus, org, checkouts } = fixture(t);
  const pending = corpus.repositories[1];
  pending.referenceOnly = true;
  corpus.id = 'example-v1';
  // An existing checkout must not leak a reference-only repository into the scan.
  pending.checkout = 'demo/service';
  const input = join(dir, 'refs.json');
  const output = join(dir, 'refs-report');
  writeFileSync(input, JSON.stringify(corpus));
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  assert.equal(spawnSync(process.execPath, [script, input, dir, output]).status, 0);
  const report = JSON.parse(readFileSync(output + '.json'));
  assert.deepEqual(report.corpus, { id: 'example-v1', version: 1 });
  assert.deepEqual(report.repositories.map(r => r.status), ['verified', 'reference-only', 'verified']);
  assert.equal(report.relations[1].revision, pending.revision);
  assert.equal(report.relations[1].status, 'pending');
  corpus.negatives[0].to = pending.repo;
  assert.throws(() => checkOrg(corpus, org, checkouts), /reference-only repository cannot be scored/);
  corpus.negatives[0].to = 'other/absent';
  corpus.relations[0].from = pending.repo;
  assert.throws(() => checkOrg(corpus, org, checkouts), /reference-only repository cannot be scored/);
});

test('a corpus with only reference repositories cannot pass as an empty scan', t => {
  const { corpus } = fixture(t);
  corpus.repositories.forEach(row => { row.referenceOnly = true; });
  assert.throws(() => validateCorpus(corpus), /reference-only repository cannot be scored/);
});

test('corpus rejects overlapping polarities but accepts distinct relationship kinds', t => {
  const { corpus } = fixture(t);
  const negative = corpus.negatives[0];
  negative.to = 'UPSTREAM/MODULE';
  assert.throws(() => validateCorpus(corpus), /contradictory corpus cases: declared and absent/);
  negative.kind = 'vendored';
  assert.doesNotThrow(() => validateCorpus(corpus));
});

test('negative uses normalized identity and never clears an unobserved sample', t => {
  const { corpus, org, checkouts } = fixture(t);
  for (const observedManifests of [undefined, [], ['nonexistent.txt']]) {
    org.repos[1].observedManifests = observedManifests;
    const report = checkOrg(corpus, org, checkouts);
    assert.equal(report.negatives[0].status, 'not evaluated');
    assert.equal(report.passed, false);
  }
  const resolved = structuredClone(org.edges[0]);
  resolved.to = 'other/absent';
  resolved.sites[0].declared = 'the-package-alias';
  org.edges.push(resolved);
  assert.equal(checkOrg(corpus, org, checkouts).negatives[0].status, 'hit');
  resolved.sites[0].identityVerified = false;
  assert.match(checkOrg(corpus, org, checkouts).negatives[0].reason, /unverified destination identity/);
  delete resolved.sites[0].identityVerified;
  corpus.negatives[0].to = 'another/name';
  resolved.sites[0].identity = { upstream: 'another/name' };
  assert.equal(checkOrg(corpus, org, checkouts).negatives[0].status, 'not evaluated');
  corpus.negatives[0].match = 'upstream';
  assert.equal(checkOrg(corpus, org, checkouts).negatives[0].status, 'hit');
});

test('CLI finds PyPI publisher under a different repository name and blocks a false negative', t => {
  const { dir, corpus } = fixture(t);
  const putRepo = (id, body) => {
    const path = join(dir, id);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'pyproject.toml'), body);
    git(path, 'init', '-q');
    git(path, 'add', '.');
    git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
    return { repo: id, revision: git(path, 'rev-parse', 'HEAD') };
  };
  corpus.repositories.push(
    putRepo('demo/consumer', '[project]\nname = "reader"\ndependencies = ["fixture-array-engine>=2.1"]\n'),
    putRepo('demo/pytorch', '[project]\nname = "fixture-array-engine"\n'));
  corpus.negatives.push({ id: 'misspelled-gold', from: 'demo/consumer', to: 'demo/pytorch', kind: 'manifest' });
  const input = join(dir, 'publisher.json'), output = join(dir, 'publisher-report');
  writeFileSync(input, JSON.stringify(corpus));
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, input, dir, output], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(readFileSync(output + '.json'));
  assert.deepEqual(report.negatives.map(row => row.status), ['clear', 'hit']);
  assert.equal(report.summary.invalidEvidence, 0);
});

test('CLI refuses to clear negatives observed only through malformed or example manifests', t => {
  const { dir, corpus } = fixture(t);
  const path = join(dir, 'demo', 'unobserved');
  mkdirSync(join(path, 'examples', 'sample'), { recursive: true });
  writeFileSync(join(path, 'package.json'), '{"name":');
  writeFileSync(join(path, 'examples', 'sample', 'package.json'), '{"name":"sample"}');
  writeFileSync(join(path, 'go.mod'), ' ');
  git(path, 'init', '-q');
  git(path, 'add', '.');
  git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  corpus.repositories.push({ repo: 'demo/unobserved', revision: git(path, 'rev-parse', 'HEAD') });
  corpus.negatives[0].from = 'demo/unobserved';
  const input = join(dir, 'unobserved.json'), output = join(dir, 'unobserved-report');
  writeFileSync(input, JSON.stringify(corpus));
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, input, dir, output], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(readFileSync(output + '.json'));
  assert.equal(report.negatives[0].status, 'not evaluated');
  assert.equal(report.invalidEvidence.length, 0);
  assert.equal(report.unscanned.length, 0);
});
