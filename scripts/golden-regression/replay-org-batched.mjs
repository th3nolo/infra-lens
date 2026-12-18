/* Run in one trusted local workspace. Receipts are private intermediates, not an import format. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { scanRepository } from '../../infra-lens/src/scanner.mjs';
import { scanOrganization } from '../../infra-lens/src/org-scan.mjs';
import { assertFullWorktree, checkOrg, fullWorktreeCheckVersion, scannableRepositories, validateAcceptanceInput } from './check-org.mjs';
import { resolveCoveragePolicy } from './org-coverage-policy.mjs';

const [work, ...args] = process.argv.slice(2);
const onlyReplay = args.includes("--replay-only");
const publishedV2 = args.includes('--published-v2');
const requested = args.filter(arg => !['--replay-only', '--published-v2'].includes(arg));
assert.ok(work, 'Usage: node replay-org-batched.mjs WORKDIR [owner/repo ...] [--replay-only] [--published-v2]');
const bytes = readFileSync(new URL('./golden-32-v2.json', import.meta.url));
const corpus = JSON.parse(bytes);
const frozen = JSON.parse(readFileSync(new URL('./golden-32-v2.membership.json', import.meta.url)));
validateAcceptanceInput(corpus, frozen);
const policy = resolveCoveragePolicy(corpus, { publishedV2 });
const scanRows = scannableRepositories(corpus, policy);
const scanByRepo = new Map(scanRows.map(r => [r.repo, r]));
const selection = requested.length ? requested.map(k => {
  assert.ok(scanByRepo.has(k), corpus.repositories.some(r => r.repo === k)
    ? 'reference-only repository cannot be scanned: ' + k : 'unknown repository: ' + k);
  return scanByRepo.get(k);
}) : scanRows;
const sha256 = x => createHash('sha256').update(x).digest('hex');
mkdirSync(resolve(work), { recursive: true });
const root = realpathSync(work);
const output = resolve(root, 'receipts');
mkdirSync(output, { recursive: true });
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
const git = (dir, args, input) => execFileSync('git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', '-C', dir, ...args], {
  encoding: 'utf8', input, env, maxBuffer: 96 * 1024 * 1024, timeout: 240_000,
  stdio: ['pipe', 'pipe', 'pipe'],
}).trimEnd();
assert.equal(git(process.cwd(), ['status', '--porcelain', '--untracked-files=all', '--', 'infra-lens']), '',
  'scanner source differs from the checked-in tree');
const scanner = git(process.cwd(), ['rev-parse', 'HEAD:infra-lens']);
// The receipt contract binds the original corpus bytes, not the report's checkout coverage.
const contract = sha256(bytes);
const sourceFiles = new Set(['package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml', '.gitmodules', 'DEPS', 'LLAMA_CPP_VERSION', '.nvmrc']);
const descendants = entry => [...corpus.relations, ...corpus.negatives].filter(r => r.from === entry.repo).map(r => r.file);
function acquire(dir, entry, patterns, localSource) {
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  // In disposable benchmark clones, materialize Git blob bytes, not
  // checkout transformations (e.g. Godot's CRLF Visual Studio templates).
  mkdirSync(resolve(dir, '.git/info'), { recursive: true });
  writeFileSync(resolve(dir, '.git/info/attributes'), '* -text !eol -filter !working-tree-encoding -ident\n');
  for (const [k,v] of [['url', localSource ?? 'https://github.com/' + entry.repo + '.git'], ['promisor', 'true'], ['partialclonefilter', 'blob:none']]) {
    git(dir, ['config', 'remote.origin.' + k, v]);
  }
  git(dir, ['fetch', '-q', '--depth=1', '--filter=blob:none', '--no-tags', '--no-recurse-submodules', 'origin', entry.revision]);
  if (patterns) git(dir, ['sparse-checkout', 'set', '--no-cone', '--stdin'], patterns);
  git(dir, ['checkout', '-q', '--detach', 'FETCH_HEAD']);
  assert.equal(git(dir, ['rev-parse', 'HEAD']), entry.revision);
  assert.equal(git(dir, ['status', '--porcelain', '--untracked-files=all']), '');
  if (localSource) git(dir, ['remote', 'set-url', 'origin', 'https://github.com/' + entry.repo + '.git']);
}
const slug = r => r.repo.replace('/', '__');
const receipt = r => resolve(output, slug(r) + '.json');
const compact = r => resolve(root, 'objects', r.repo);
const escapePattern = p => '/' + p.replace(/[*?\[\]\\]/g, '\\$&');
function record(r) {
  const saved = receipt(r);
  if (existsSync(saved)) {
    const recovered = JSON.parse(readFileSync(saved, 'utf8'));
    if (recovered.fullWorktreeCheck === fullWorktreeCheckVersion && recovered.scanner === scanner &&
        recovered.contract === contract && recovered.repo === r.repo && recovered.revision === r.revision && existsSync(compact(r))) return;
  }
  const reuse = process.env.INFRA_GOLDEN_RECOVER_REPO === r.repo && process.env.INFRA_GOLDEN_RECOVER_ROOT;
  const capacity = statfsSync(root);
  assert.ok(capacity.bavail * capacity.bsize >= (reuse ? 256 * 1024 ** 2 : 2 * 1024 ** 3),
    'insufficient free disk for checkout or local evidence retention');
  const full = reuse ? realpathSync(reuse) : mkdtempSync(resolve(root, 'active-full-'));
  if (reuse) {
    // Do not remove an invalid recovery checkout on failure.
    assert.ok(dirname(full) === root && basename(full).startsWith('active-full-'),
      'recovery checkout must be an active-full-* directory directly inside the scratch root');
    assertFullWorktree(full, r.revision);
  }
  let recorded = false;
  try {
    if (!reuse) {
      acquire(full, r);
      assertFullWorktree(full, r.revision);
    }
    const s = scanRepository(full, r.repo.toLowerCase(), 'Golden corpus', { includeDependencies: true, dependencyMap: corpus.dependencyMap });
    assert.equal(s.scanMeta?.commitSha, r.revision, 'full worktree did not produce pinned scan metadata');
    assert.ok(s.dependencies?.edges && s.dependencies?.nodes, 'no dependency result');
    const paths = new Set([...sourceFiles, ...descendants(r), ...(s.dependencies.observedManifests ?? []),
      ...s.dependencies.edges.flatMap(e => (e.sites ?? []).filter(x => x.line != null).map(x => x.file))]);
    let hasWorkspaces = false;
    try { hasWorkspaces = Boolean(JSON.parse(readFileSync(resolve(full, 'package.json'), 'utf8')).workspaces); } catch {}
    if (hasWorkspaces) {
      for (const path of git(full, ['ls-tree', '-rz', '--name-only', r.revision]).split('\0')) {
        if (path.endsWith('/package.json')) paths.add(path);
      }
    }
    const patterns = [...paths].filter(p => typeof p === 'string' && p && !p.endsWith('/') && !/[\r\n\0]/.test(p)).map(escapePattern);
    const slim = compact(r);
    if (existsSync(slim)) rmSync(slim, { recursive: true, force: true });
    git(full, ['config', 'uploadpack.allowFilter', 'true']);
    git(full, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
    acquire(slim, r, patterns.join('\n') + '\n', full);
    const value = { fullWorktreeCheck: fullWorktreeCheckVersion, scanner, contract, repo: r.repo, revision: r.revision, scanMeta: s.scanMeta, dependencies: s.dependencies };
    writeFileSync(saved + '.tmp', JSON.stringify(value));
    renameSync(saved + '.tmp', saved);
    recorded = true;
    console.error('recorded ' + r.repo);
  } finally {
    if ((!reuse || recorded) && existsSync(full)) rmSync(full, { recursive: true, force: true });
  }
}
for (const r of onlyReplay ? [] : selection) {
  try { record(r); } catch (e) { console.error('failed ' + r.repo + ': ' + String(e.message).slice(0, 500)); }
}
const checkouts = new Map(), scans = new Map();
const inventory = scanRows.flatMap(r => {
  if (!existsSync(receipt(r))) return [];
  const v = JSON.parse(readFileSync(receipt(r), 'utf8'));
  if (v.fullWorktreeCheck !== fullWorktreeCheckVersion) {
    console.error('rescan required for legacy receipt: ' + r.repo);
    return [];
  }
  assert.deepEqual([v.scanner, v.contract, v.repo, v.revision], [scanner, contract, r.repo, r.revision], 'receipt does not match exact scanner/input');
  const checkout = realpathSync(compact(r));
  assert.equal(git(checkout, ['rev-parse', 'HEAD']), r.revision);
  assert.equal(git(checkout, ['status', '--porcelain', '--untracked-files=all']), '');
  checkouts.set(r.repo.toLowerCase(), checkout);
  scans.set(checkout, { scanMeta: v.scanMeta, dependencies: v.dependencies });
  return [{ ...r, checkout }];
});
const org = inventory.length ? scanOrganization({ version: 1, organization: 'Golden corpus',
  repositories: inventory, dependencyMap: corpus.dependencyMap }, root, { scan: path => {
  assert.ok(scans.has(path), 'missing local scan receipt');
  return scans.get(path);
} }).org : { repos: [], edges: [] };
const report = checkOrg(corpus, org, checkouts, { publishedV2 });
report.passed &&= report.relations.some(row => ['org', 'upstream'].includes(row.match));
report.replay = { scanner, contract, fullWorktreeCheck: fullWorktreeCheckVersion, mode: 'full-worktree scans in batches; global join and pinned Git evidence replay', receipts: inventory.length };
const reportName = publishedV2 ? 'report.published-v2.json' : 'report.json';
const temporaryReport = resolve(root, reportName + '.' + process.pid + '.tmp');
writeFileSync(temporaryReport, JSON.stringify(report, null, 2) + '\n');
renameSync(temporaryReport, resolve(root, reportName));
console.log(JSON.stringify({ passed: report.passed, summary: report.summary, coverage: report.coverage, coveragePolicy: report.coveragePolicy, unscanned: report.unscanned, replay: report.replay }));
process.exitCode = report.passed ? 0 : 1;
