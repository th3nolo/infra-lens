import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkOrg, scannableRepositories, validateAcceptanceInput } from './check-org.mjs';
import { resolveCoveragePolicy } from './org-coverage-policy.mjs';

const script = fileURLToPath(new URL('./check-org.mjs', import.meta.url));
function setup(t, { includeForks = false, withGitlink = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'infra-org-membership-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checkout = join(dir, 'demo', 'consumer');
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, '.gitmodules'),
    '[submodule "src/llvm-project"]\n\tpath = src/llvm-project\n\turl = https://github.com/rust-lang/llvm-project.git\n');
  function commitFixture(root, name, gitlink) {
    const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name }));
    git('init', '-q');
    git('add', '.');
    if (gitlink) {
      mkdirSync(join(root, 'src', 'llvm-project'), { recursive: true });
      git('update-index', '--add', '--cacheinfo', '160000,' + gitlink + ',src/llvm-project');
    }
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
      'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  const unrelated = join(dir, 'test', 'unrelated');
  mkdirSync(unrelated, { recursive: true });
  function repository(repo) {
    const target = join(dir, repo);
    mkdirSync(target, { recursive: true });
    return { repo, revision: commitFixture(target, repo) };
  }
  // A positive declaration needs a consumer gitlink even when its fork is outside the inventory.
  const fork = repository('rust-lang/llvm-project');
  const forkRows = includeForks ? [fork, repository('llvm/llvm-project')] : [];
  const corpus = { version: 1, id: 'reviewed-demo', scope: 'acceptance',
    repositories: [{ repo: 'demo/consumer', revision: commitFixture(checkout, 'consumer', withGitlink ? fork.revision : null) },
      { repo: 'test/unrelated', revision: commitFixture(unrelated, 'unrelated') }, ...forkRows],
    relations: [{ id: 'llvm-upstream', from: 'demo/consumer', to: 'llvm/llvm-project', kind: 'submodule',
      match: 'upstream', file: '.gitmodules', line: 3 }, {
      id: 'pending-with-match', from: 'demo/consumer', to: 'demo',
      kind: 'submodule', match: 'org', pending: 'fixture excludes this source',
    }],
    negatives: [{ id: 'unrelated', from: 'demo/consumer', to: 'test/unrelated', kind: 'manifest' }],
  };
  const membership = { version: 1, corpusId: corpus.id, ...structuredClone({
    repositories: corpus.repositories, relations: corpus.relations, negatives: corpus.negatives }) };
  const input = join(dir, 'corpus.json');
  const frozen = join(dir, 'frozen.json');
  const out = join(dir, 'result');
  return { corpus, membership, out, dir, invoke({ withMembership = true } = {}) {
    writeFileSync(input, JSON.stringify(corpus));
    writeFileSync(frozen, JSON.stringify(membership));
    return spawnSync(process.execPath, [script, input, dir, out,
      ...(withMembership ? ['--expected-membership', frozen] : [])], { encoding: 'utf8' });
  } };
}

test('CLI acceptance exercises a real pinned upstream citation and prints pending match level', t => {
  const { invoke, out } = setup(t);
  const result = invoke();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(readFileSync(out + '.json'));
  assert.equal(report.corpus.scope, 'acceptance');
  assert.equal(report.relations[0].match, 'upstream');
  assert.equal(report.relations[0].evidence.line, 3);
  assert.equal(report.relations[1].expectedMatch, 'org');
  assert.match(readFileSync(out + '.md', 'utf8'), /pending \| org/);
});

test('CLI rejects missing membership or a same-size substitution and names the affected cases', t => {
  const { corpus, invoke } = setup(t);
  assert.match(invoke({ withMembership: false }).stderr, /separate frozen membership/);
  const missing = { ...corpus.relations[1] };
  corpus.relations[1].id = 'replacement';
  let result = invoke();
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /missing relations: pending-with-match; unexpected relations: replacement/);
  corpus.relations[1] = missing;
  corpus.relations[0].pending = 'not detected';
  corpus.relations[1] = { ...missing, pending: undefined, file: '.gitmodules' };
  result = invoke();
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /changed relations: llvm-upstream/);
  assert.match(result.stderr, /changed relations: pending-with-match/);
});

test('an exact-only acceptance fails, but the same case can pass with an explicit smoke label', t => {
  const { corpus, membership, invoke, out } = setup(t);
  corpus.relations[0].to = 'rust-lang/llvm-project';
  corpus.relations[0].match = 'exact';
  membership.relations = structuredClone(corpus.relations);
  let result = invoke();
  assert.equal(result.status, 1, result.stderr);
  let report = JSON.parse(readFileSync(out + '.json'));
  assert.equal(report.relations[0].match, 'exact');
  assert.match(report.acceptanceProblems[0], /No non-exact match/);
  corpus.scope = 'smoke';
  result = invoke({ withMembership: false });
  assert.equal(result.status, 0, result.stderr);
  report = JSON.parse(readFileSync(out + '.json'));
  assert.equal(report.corpus.scope, 'smoke');
  assert.match(readFileSync(out + '.md', 'utf8'), /^# Organization dependency smoke test/);
});

test('a declaration without a gitlink cannot satisfy an upstream label even with both checkouts', t => {
  const { invoke, out } = setup(t, { includeForks: true, withGitlink: false });
  assert.equal(invoke().status, 1);
  const report = JSON.parse(readFileSync(out + '.json'));
  assert.deepEqual(report.unscanned, []);
  assert.equal(report.relations[0].status, 'missed');
});

test('pinned fork is the physical endpoint even when its upstream checkout is also inventoried', t => {
  const { corpus, membership, dir, invoke, out } = setup(t, { includeForks: true });
  const result = invoke();
  assert.equal(result.status, 0, readFileSync(out + '.md', 'utf8'));
  let report = JSON.parse(readFileSync(out + '.json', 'utf8'));
  assert.equal(report.relations[0].match, 'upstream');
  assert.equal(report.relations[0].matchedRepo, 'rust-lang/llvm-project');

  corpus.relations[0].match = 'exact';
  membership.relations = structuredClone(corpus.relations);
  assert.equal(invoke().status, 1);
  report = JSON.parse(readFileSync(out + '.json', 'utf8'));
  assert.equal(report.relations[0].status, 'missed');

  corpus.scope = 'smoke';
  corpus.relations[0].to = 'rust-lang/llvm-project';
  assert.equal(invoke({ withMembership: false }).status, 0);
  report = JSON.parse(readFileSync(out + '.json', 'utf8'));
  assert.equal(report.relations[0].match, 'exact');

  corpus.scope = 'acceptance';
  Object.assign(corpus.relations[0], { match: 'upstream', to: 'llvm/llvm-project' });
  membership.relations = structuredClone(corpus.relations);
  rmSync(join(dir, 'rust-lang', 'llvm-project'), { recursive: true });
  assert.equal(invoke().status, 1);
  report = JSON.parse(readFileSync(out + '.json', 'utf8'));
  assert.equal(report.relations[0].status, 'missed');
});

test('frozen upstream attribution allows an out-of-inventory fork without claiming a join', t => {
  const { corpus, membership, invoke, out } = setup(t, { includeForks: true });
  corpus.repositories = corpus.repositories.filter(r => r.repo !== 'rust-lang/llvm-project');
  membership.repositories = structuredClone(corpus.repositories);
  assert.equal(invoke().status, 1);
  corpus.relations[0].mode = 'upstream-attribution';
  assert.equal(invoke().status, 2);
  membership.relations = structuredClone(corpus.relations);
  assert.equal(invoke().status, 0, readFileSync(out + '.md', 'utf8'));
  const row = JSON.parse(readFileSync(out + '.json', 'utf8')).relations[0];
  assert.deepEqual([row.match, row.matchedRepo, row.joined], ['upstream', 'rust-lang/llvm-project', false]);
});

test('scoped negative cannot clear if its exact manifest was not read', t => {
  const { corpus, membership, invoke, out } = setup(t);
  corpus.negatives[0].file = 'package.json';
  assert.equal(invoke().status, 2);
  membership.negatives = structuredClone(corpus.negatives);
  assert.equal(invoke().status, 0);
  corpus.negatives[0].file = 'nested/package.json';
  membership.negatives = structuredClone(corpus.negatives);
  assert.equal(invoke().status, 1);
  const row = JSON.parse(readFileSync(out + '.json', 'utf8')).negatives[0];
  assert.equal(row.status, 'not evaluated');
});

test('a mutable identity map cannot change frozen attribution', t => {
  const { corpus, membership, invoke } = setup(t);
  corpus.dependencyMap = { schemaVersion: 1, entries: {
    'rust-lang/llvm-project': { repo: 'rust-lang/llvm-project', upstream: 'llvm/llvm-project' },
  } };
  assert.match(invoke().stderr, /frozen dependency identity map differs/);
  membership.dependencyMap = structuredClone(corpus.dependencyMap);
  assert.equal(invoke().status, 0);
});

test('acceptance fails when an otherwise unreferenced inventory checkout is absent', t => {
  const { corpus, membership, invoke, out } = setup(t);
  corpus.repositories.push({ repo: 'demo/unobserved', revision: corpus.repositories[0].revision });
  membership.repositories = structuredClone(corpus.repositories);
  assert.equal(invoke().status, 1);
  const report = JSON.parse(readFileSync(out + '.json', 'utf8'));
  assert.deepEqual(report.unscanned, ['demo/unobserved']);
});

// Independent release values published in #145; changing both input files must
// not silently change the acceptance contract even when their membership agrees.
const released = {
  'golden-32-v2.json': '4e3829a5525abc2066e3b4f1b2d4d8d7bb30aee3b5ac08bb3cc7cb3572365107',
  'golden-32-v2.membership.json': '45177958cd6e2feebd256eb4615158b2aa4db69b142c995ccbffd5edd61d37d0',
  'golden-32-v2.md': 'd88403496d83a30572bd5e846ada5b6b3ef181a6d5c7907f90174bc05d6ed178',
};
const v2Bytes = name => readFileSync(new URL(name, import.meta.url));
const v2Inputs = () => [JSON.parse(v2Bytes('golden-32-v2.json')),
  JSON.parse(v2Bytes('golden-32-v2.membership.json'))];

test('released v2 pair is frozen against independently published hashes and denominators', () => {
  for (const [name, hash] of Object.entries(released)) {
    assert.equal(createHash('sha256').update(v2Bytes(name)).digest('hex'), hash, name);
  }
  const [corpus, frozen] = v2Inputs();
  validateAcceptanceInput(corpus, frozen);
  assert.equal(corpus.repositories.length, 32);
  assert.deepEqual(corpus.repositories.filter(row => row.referenceOnly).map(row => row.repo), ['chromium/chromium']);
  const measured = corpus.relations.filter(row => !row.pending);
  assert.equal(measured.length, 18);
  assert.equal(corpus.relations.filter(row => row.pending).length, 9);
  assert.deepEqual(measured.filter(row => (row.match ?? 'exact') !== 'exact').map(({ id, match }) => [id, match]),
    [['tidb-to-cockroachdb-org', 'org']]);
  assert.equal(corpus.negatives.filter(row => !row.pending).length, 8);
  assert.equal(corpus.negatives.filter(row => row.pending).length, 5);
});

test('v2 CLI names missing or changed frozen members before dangling-relation validation', t => {
  const dir = mkdtempSync(join(tmpdir(), 'infra-org-v2-membership-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = join(dir, 'corpus.json');
  const membership = join(dir, 'frozen.json');
  const base = v2Inputs();
  writeFileSync(membership, JSON.stringify(base[1]));
  const cases = [
    [c => { c.repositories = c.repositories.filter(row => row.repo !== 'pingcap/tidb'); }, /missing repositories: pingcap\/tidb/],
    [c => { c.relations = c.relations.filter(row => row.id !== 'tidb-to-cockroachdb-org'); }, /missing relations: tidb-to-cockroachdb-org/],
    [c => { c.negatives = c.negatives.filter(row => row.id !== 'no-etcd-to-tidb'); }, /missing negatives: no-etcd-to-tidb/],
    [c => { c.relations.find(row => row.id === 'tidb-to-cockroachdb-org').match = 'exact'; }, /changed relations: tidb-to-cockroachdb-org/],
    [c => { c.repositories[0] = null; }, /invalid.*repository pin/i],
    [c => { c.negatives[0] = null; }, /invalid or duplicate corpus case: <missing ID>/],
  ];
  for (const [mutate, message] of cases) {
    const corpus = structuredClone(base[0]);
    mutate(corpus);
    writeFileSync(manifest, JSON.stringify(corpus));
    const result = spawnSync(process.execPath,
      [script, manifest, dir, join(dir, 'out'), '--expected-membership', membership], { encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, message);
  }
});

test('v2 coverage policy adds exactly the pinned Chromium checkout without changing either corpus file', () => {
  const [corpus, frozen] = v2Inputs();
  const before = structuredClone(corpus);
  const full = resolveCoveragePolicy(corpus);
  const published = resolveCoveragePolicy(corpus, { publishedV2: true });
  assert.equal(full.id, 'golden-32-v2-full-chromium-v1');
  assert.equal(published.id, 'golden-32-v2-published-v1');
  assert.match(full.sha256, /^[a-f0-9]{64}$/);
  assert.notEqual(full.sha256, published.sha256);
  assert.deepEqual(full, resolveCoveragePolicy(corpus));
  assert.deepEqual(scannableRepositories(corpus, full).filter(row => !scannableRepositories(corpus, published).includes(row))
    .map(row => [row.repo, row.revision]), [['chromium/chromium', '0e373515f153550e0fecece02c3d7a90e01ad019']]);
  assert.equal(scannableRepositories(corpus, full).length, 32);
  assert.equal(scannableRepositories(corpus, published).length, 31);
  assert.deepEqual(corpus, before);
  validateAcceptanceInput(corpus, frozen);
  const mispinned = structuredClone(corpus);
  mispinned.repositories.find(row => row.repo === 'chromium/chromium').revision = 'a'.repeat(40);
  assert.throws(() => resolveCoveragePolicy(mispinned), /published reference pin/);
});

test('v2 checkout CLI visibly requires Chromium by default but reproduces the published denominator', t => {
  const dir = mkdtempSync(join(tmpdir(), 'infra-org-v2-coverage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = ['golden-32-v2.json', 'golden-32-v2.membership.json']
    .map(name => fileURLToPath(new URL(name, import.meta.url)));
  function run(name, args) {
    const output = join(dir, name);
    const result = spawnSync(process.execPath, [script, paths[0], dir, output,
      '--expected-membership', paths[1], ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(readFileSync(output + '.json'));
    assert.equal(report.passed, false);
    assert.equal(report.coverage.repositories, 32);
    assert.equal(report.coverage.verified, 0);
    assert.equal(report.summary.measurable, 18);
    assert.equal(report.summary.pending, 9);
    assert.equal(report.coverage.negativesPending, 5);
    assert.equal(report.coverage.negativesNotEvaluated, 8);
    assert.match(readFileSync(output + '.md', 'utf8'), /Repositories: 0\/32 verified/);
    return report;
  }
  const full = run('full', []);
  const published = run('published', ['--published-v2']);
  assert.ok(full.unscanned.includes('chromium/chromium'));
  assert.ok(!published.unscanned.includes('chromium/chromium'));
  assert.equal(full.coverage.referenceOnly, 0);
  assert.equal(published.coverage.referenceOnly, 1);
  assert.deepEqual(full.relations, published.relations);
  assert.deepEqual(full.negatives, published.negatives);
  assert.equal(full.relations.filter(row => row.from === 'chromium/chromium' && row.status === 'pending').length, 4);
});

test('v2 batch CLI keeps the same scan receipt contract but uses distinct report policies', t => {
  const dir = mkdtempSync(join(tmpdir(), 'infra-org-v2-batch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const batch = fileURLToPath(new URL('./replay-org-batched.mjs', import.meta.url));
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  function run(args, reportName) {
    const result = spawnSync(process.execPath, [batch, dir, '--replay-only', ...args], { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(readFileSync(join(dir, reportName)));
    assert.equal(report.passed, false);
    assert.equal(report.replay.receipts, 0);
    assert.match(result.stdout, /coveragePolicy/);
    return report;
  }
  const full = run(['chromium/chromium'], 'report.json');
  const published = run(['--published-v2'], 'report.published-v2.json');
  assert.equal(full.replay.contract, released['golden-32-v2.json']);
  assert.equal(full.replay.contract, published.replay.contract);
  assert.equal(full.replay.scanner, published.replay.scanner);
  assert.equal(full.replay.fullWorktreeCheck, published.replay.fullWorktreeCheck);
  assert.notEqual(full.coveragePolicy.sha256, published.coveragePolicy.sha256);
  assert.equal(full.unscanned.length, 32);
  assert.equal(published.unscanned.length, 31);
  const rejected = spawnSync(process.execPath, [batch, dir, '--replay-only', '--published-v2', 'chromium/chromium'],
    { cwd: repo, encoding: 'utf8' });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /reference-only repository cannot be scanned: chromium\/chromium/);
});

test('verified full Chromium updates only the displayed reason of its frozen pending labels', () => {
  const [corpus] = v2Inputs();
  const chromium = corpus.repositories.find(row => row.repo === 'chromium/chromium');
  const stub = { repos: [{ id: chromium.repo, commitSha: chromium.revision }], edges: [] };
  const checkouts = new Map([[chromium.repo, '/mock-verified-checkout']]);
  const full = checkOrg(corpus, stub, checkouts);
  const published = checkOrg(corpus, stub, checkouts, { publishedV2: true });
  assert.equal(full.coverage.verified, 1);
  assert.equal(published.coverage.verified, 0);
  assert.equal(full.summary.pending, 9);
  assert.equal(full.summary.measurable, 18);
  assert.deepEqual(full.relations.filter(row => row.from !== chromium.repo),
    published.relations.filter(row => row.from !== chromium.repo));
  assert.deepEqual(full.negatives, published.negatives);
  const pending = full.relations.filter(row => row.from === chromium.repo);
  assert.equal(pending.length, 4);
  for (const row of pending) {
    const original = corpus.relations.find(input => input.id === row.id);
    assert.equal(row.status, 'pending');
    assert.match(row.reason, /Full Chromium checkout verified.*not scored/);
    assert.equal(row.publishedPendingReason, original.pending);
    assert.equal(published.relations.find(input => input.id === row.id).reason, original.pending);
  }
});
