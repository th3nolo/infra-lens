import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    repositories: [{ repo: 'demo/service', revision }, { repo: 'demo/pending', revision, referenceOnly: true }, { repo: 'other/absent', revision: targetPin }],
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
  delete corpus.repositories[1].referenceOnly;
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
  delete corpus.repositories[1].referenceOnly;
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

test('partial manifest coverage cannot clear a negative scoped to the capped file', t => {
  const { dir, checkout, corpus } = fixture(t);
  writeFileSync(join(checkout, 'package.json'), JSON.stringify({
    name: 'consumer', dependencies: { example: 'github:other/absent' }, description: 'x'.repeat(8200),
  }));
  git(checkout, 'add', 'package.json');
  git(checkout, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    'commit', '-qm', 'record a single-line manifest');
  corpus.repositories[0].revision = git(checkout, 'rev-parse', 'HEAD');
  corpus.negatives[0].file = 'package.json';
  const input = join(dir, 'capped.json'), output = join(dir, 'capped-report');
  writeFileSync(input, JSON.stringify(corpus));
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check-org.mjs', import.meta.url)),
    input, dir, output], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(readFileSync(output + '.json'));
  assert.equal(report.negatives[0].status, 'not evaluated');
  assert.equal(report.relations[0].status, 'detected');
  assert.deepEqual(report.unscanned, []);
  assert.deepEqual(report.invalidEvidence, []);
});

test('CLI rejects sparse and hidden index entries before scanning a pinned checkout', t => {
  const { dir, checkout, corpus } = fixture(t);
  corpus.repositories = corpus.repositories.filter(row => row.repo !== 'demo/pending');
  corpus.relations = corpus.relations.filter(row => row.id !== 'pending');
  const input = join(dir, 'worktree.json'), output = join(dir, 'worktree-report');
  writeFileSync(input, JSON.stringify(corpus));
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, input, dir, output], { encoding: 'utf8' });
  const full = run();
  assert.equal(full.status, 0, full.stderr);
  git(checkout, 'sparse-checkout', 'set', '--no-cone', '/go.mod');
  assert.throws(() => readFileSync(join(checkout, 'vendor/other/source.txt')), { code: 'ENOENT' });
  assert.equal(git(checkout, 'status', '--porcelain'), '');
  const expectRejected = () => {
    const result = run();
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Golden requires a full worktree/);
    assert.deepEqual(JSON.parse(readFileSync(output + '.json')).unscanned, ['demo/service']);
  };
  expectRejected();
  git(checkout, 'sparse-checkout', 'disable');
  for (const flag of ['skip-worktree', 'assume-unchanged']) {
    git(checkout, 'update-index', '--' + flag, 'vendor/other/source.txt');
    expectRejected();
    git(checkout, 'update-index', '--no-' + flag, 'vendor/other/source.txt');
  }
  const restored = run();
  assert.equal(restored.status, 0, restored.stderr);
});

test('batched replay rejects a sparse recovery and ignores receipts predating the full-worktree check', t => {
  const { dir, checkout, corpus } = fixture(t);
  corpus.scope = 'acceptance';
  corpus.id = 'batched-fixture';
  // Keep only the one eligible recovery fixture; this test must never fetch.
  corpus.repositories = corpus.repositories.filter(row => row.repo === 'demo/service');
  corpus.relations = corpus.relations.filter(row => row.from === 'demo/service');
  corpus.negatives[0].pending = 'no target checkout in this fixture';
  corpus.repositories.push({ repo: 'chromium/chromium', revision: 'a'.repeat(40), referenceOnly: true });
  const scripts = join(dir, 'scripts/golden-regression');
  const full = join(dir, 'active-full-fixture');
  renameSync(checkout, full);
  mkdirSync(scripts, { recursive: true });
  symlinkSync(fileURLToPath(new URL('../../infra-lens', import.meta.url)), join(dir, 'infra-lens'), 'dir');
  for (const name of ['check-org.mjs', 'org-membership.mjs', 'org-coverage-policy.mjs', 'replay-org-batched.mjs']) {
    copyFileSync(new URL(name, import.meta.url), join(scripts, name));
  }
  writeFileSync(join(scripts, 'golden-32-v2.json'), JSON.stringify(corpus));
  writeFileSync(join(scripts, 'golden-32-v2.membership.json'),
    JSON.stringify({ ...corpus, corpusId: corpus.id }));
  git(dir, 'init', '-q');
  git(dir, 'add', '--', 'infra-lens');
  git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'scanner witness');
  const replay = (args, env = {}) => spawnSync(process.execPath,
    [join(scripts, 'replay-org-batched.mjs'), dir, ...args],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env,
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.https.allow', GIT_CONFIG_VALUE_0: 'never' } });
  git(full, 'sparse-checkout', 'set', '--no-cone', '/go.mod');
  const explicit = replay(['chromium/chromium']);
  assert.equal(explicit.status, 1, explicit.stderr);
  assert.match(explicit.stderr, /reference-only repository cannot be scanned: chromium\/chromium/);
  const sparse = replay([],
    { INFRA_GOLDEN_RECOVER_REPO: 'demo/service', INFRA_GOLDEN_RECOVER_ROOT: full });
  assert.equal(sparse.status, 1, sparse.stderr);
  assert.match(sparse.stderr, /failed demo\/service: Golden requires a full worktree/);
  const receipt = join(dir, 'receipts', 'demo__service.json');
  assert.ok(!existsSync(receipt));
  assert.ok(existsSync(full));
  writeFileSync(receipt, '{}');
  writeFileSync(join(dir, 'receipts', 'chromium__chromium.json'), 'invalid JSON that must not be read');
  const legacy = replay(['--replay-only']);
  assert.equal(legacy.status, 1, legacy.stderr);
  assert.match(legacy.stderr, /rescan required for legacy receipt: demo\/service/);
  const report = JSON.parse(readFileSync(join(dir, 'report.json')));
  assert.equal(report.replay.receipts, 0);
  assert.equal(report.repositories.find(row => row.repo === 'chromium/chromium').status, 'reference-only');
  assert.ok(!report.unscanned.includes('chromium/chromium'));
  assert.doesNotMatch(sparse.stderr, /failed chromium/);
});

test('CLI requires even unused scannable pins in smoke and replay', t => {
  const { dir, corpus } = fixture(t);
  const input = join(dir, 'scope-corpus.json');
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  for (const scope of ['smoke', undefined]) {
    corpus.scope = scope;
    const output = join(dir, scope ?? 'replay');
    const run = () => {
      writeFileSync(input, JSON.stringify(corpus));
      const result = spawnSync(process.execPath, [script, input, dir, output], { encoding: 'utf8' });
      return { result, report: JSON.parse(readFileSync(output + '.json')) };
    };
    corpus.repositories[1].referenceOnly = true;
    const good = run();
    assert.equal(good.result.status, 0, good.result.stderr);
    assert.equal(good.report.summary.measurable, 1);
    const missing = { repo: 'demo/unused', revision: corpus.repositories[0].revision };
    corpus.repositories.push(missing);
    const bad = run();
    assert.equal(bad.result.status, 1, bad.result.stderr);
    assert.equal(bad.report.passed, false);
    assert.deepEqual(bad.report.unscanned, ['demo/unused']);
    assert.equal(bad.report.summary.detected, 1);
    assert.equal(bad.report.summary.measurable, 1);
    assert.match(readFileSync(output + '.md', 'utf8'), /Unscanned or wrong revision: demo\/unused/);
    corpus.repositories.pop();
  }
});

test('CLI rejects semantic relation duplicates before writing scores', t => {
  const { dir, corpus } = fixture(t);
  corpus.scope = 'smoke';
  const input = join(dir, 'duplicate-corpus.json');
  const output = join(dir, 'duplicate-report');
  const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
  const row = corpus.relations[0];
  corpus.relations.push({ ...row, id: 'copy', from: 'DEMO/service', to: 'UPSTREAM/module', match: 'exact' });
  writeFileSync(input, JSON.stringify(corpus));
  const result = spawnSync(process.execPath, [script, input, dir, output], { encoding: 'utf8' });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /duplicate relation evidence: declared and copy/);
  assert.equal(existsSync(output + '.json'), false);
  corpus.relations[2].line++;
  assert.doesNotThrow(() => validateCorpus(corpus));
  corpus.relations[2].line--;
  corpus.relations[2].version = 'v1.2.4';
  assert.doesNotThrow(() => validateCorpus(corpus));
});
