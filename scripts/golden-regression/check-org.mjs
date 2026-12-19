import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

import { validateMembership } from './org-membership.mjs';
import { isReferenceOnly, resolveCoveragePolicy } from './org-coverage-policy.mjs';

const repoId = /^[a-z\d_.-]+\/[a-z\d_.-]+$/i;
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const repoKey = (id) => String(id).toLowerCase();
const joined = edge => edge.joined ?? (edge.inSet === true);
const flat = (value) => String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
const git = (root, ...args) => execFileSync('git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', '-C', root, ...args], {
  encoding: 'utf8', maxBuffer: 96 * 1024 * 1024, timeout: 60_000,
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// This is an input contract for Golden scans, not for sparse citation stores.
export const fullWorktreeCheckVersion = 1;
export function assertFullWorktree(root, revision) {
  if (realpathSync(git(root, 'rev-parse', '--show-toplevel').trim()) !== root ||
      git(root, 'rev-parse', 'HEAD').trim() !== revision) {
    throw new Error('expected checkout root at the pinned revision');
  }
  const sparse = git(root, 'config', '--type=bool', '--default=false', '--get', 'core.sparseCheckout').trim();
  // -v reports lowercase tags for assume-unchanged files. Neither those
  // nor skip-worktree entries are reliably inspected by git status.
  const entries = git(root, 'ls-files', '-v', '-z');
  if (sparse === 'true' || /(?:^|\0)[Sa-z] /.test(entries)) {
    throw new Error('Golden requires a full worktree without sparse or hidden index entries');
  }
  if (git(root, 'status', '--porcelain', '--untracked-files=all').trim()) {
    throw new Error('Golden requires a clean worktree');
  }
}
const safeRelative = (s) => typeof s === 'string' && s !== '' && !s.includes('\\') && !s.includes('\0') &&
  !isAbsolute(s) && s.replace(/\/$/, '').split('/').every((part) => part && part !== '.' && part !== '..' && part !== '.git');

export function validateAcceptanceInput(corpus, expectedMembership) {
  // Establish enough shape for useful membership errors before checking graph cross-references.
  if (corpus?.version === 1 &&
      Array.isArray(corpus.repositories) && corpus.repositories.every(row => typeof row?.repo === 'string') &&
      [corpus.relations, corpus.negatives].every(rows => Array.isArray(rows) && rows.every(row =>
        typeof row?.id === 'string' && typeof row.from === 'string' && typeof row.to === 'string'))) {
    validateMembership(corpus, expectedMembership);
    return validateCorpus(corpus);
  }
  return validateCorpus(corpus);
}

export const scannableRepositories = (corpus, policy = resolveCoveragePolicy(corpus)) =>
  corpus.repositories.filter(row => !isReferenceOnly(row, policy));

export function validateCorpus(corpus) {
  if (corpus?.version !== 1 || !Array.isArray(corpus.repositories) || !Array.isArray(corpus.relations) ||
      !Array.isArray(corpus.negatives) || !corpus.relations.some((row) => row && !row.pending)) {
    throw new Error('expected a nonempty version 1 dependency corpus');
  }
  const pins = new Map();
  const references = new Set();
  for (const row of corpus.repositories) {
    const { repo, revision, checkout, referenceOnly } = row ?? {};
    if (typeof repo !== 'string' || !repoId.test(repo) || !safeRelative(repo) || !sha.test(revision) ||
        (checkout !== undefined && !safeRelative(checkout)) ||
        (referenceOnly !== undefined && typeof referenceOnly !== 'boolean') || pins.has(repoKey(repo))) {
      throw new Error(`invalid or duplicate repository pin: ${repo}`);
    }
    pins.set(repoKey(repo), revision);
    if (referenceOnly) references.add(repoKey(repo));
  }
  const ids = new Set();
  for (const row of [...corpus.relations, ...corpus.negatives]) {
    if (typeof row?.id !== 'string' || !row.id || ids.has(row.id) || !pins.has(repoKey(row.from)) ||
        typeof row.to !== 'string' || !row.to || /[\r\n\0]/.test(row.to)) {
      throw new Error(`invalid or duplicate corpus case: ${row?.id ?? '<missing ID>'}`);
    }
    ids.add(row.id);
  }
  const measuredEvidence = new Map();
  for (const row of corpus.relations) {
    if (row.mode !== undefined && (row.mode !== 'upstream-attribution' || row.match !== 'upstream')) throw new Error(`invalid relation mode: ${row.id}`);
    if (row.pending !== undefined && (typeof row.pending !== 'string' || !row.pending)) throw new Error(`invalid pending reason: ${row.id}`);
    if (!row.pending && (typeof row.kind !== 'string' || !row.kind || !safeRelative(row.file) ||
      (row.line !== undefined && (!Number.isSafeInteger(row.line) || row.line < 1)) ||
      (row.text !== undefined && (typeof row.text !== 'string' || !row.text.trim())) ||
      !['exact', 'org', 'upstream'].includes(row.match ?? 'exact'))) throw new Error(`invalid expected evidence: ${row.id}`);
    if (row.pending) continue;
    // Use the same normalization and evidence discriminators as the scorer.
    const key = JSON.stringify([repoKey(row.from), repoKey(row.to), row.kind,
      row.file.replace(/\/$/, ''), row.line, row.text, row.version, row.match ?? 'exact', row.mode]);
    if (measuredEvidence.has(key)) {
      throw new Error(`duplicate relation evidence: ${measuredEvidence.get(key)} and ${row.id}`);
    }
    measuredEvidence.set(key, row.id);
  }
  for (const row of corpus.negatives) {
    if ((row.file !== undefined && (!safeRelative(row.file) || row.kind !== 'manifest')) ||
        (row.kind !== undefined && (typeof row.kind !== 'string' || !row.kind)) ||
        !['exact', 'org', 'upstream'].includes(row.match ?? 'exact') ||
        (row.pending !== undefined && (typeof row.pending !== 'string' || !row.pending.trim()))) {
      throw new Error(`invalid negative evidence scope: ${row.id}`);
    }
    const conflict = corpus.relations.find(positive => repoKey(positive.from) === repoKey(row.from) &&
      (repoKey(positive.to) === repoKey(row.to) || (row.match === 'org' && repoId.test(positive.to) &&
        repoKey(positive.to).split('/')[0] === repoKey(row.to))) && (!row.kind || !positive.kind || positive.kind === row.kind) &&
      (!row.file || !positive.file || row.file === positive.file));
    if (conflict) throw new Error(`contradictory corpus cases: ${conflict.id} and ${row.id}`);
  }
  for (const row of [...corpus.relations.filter(row => !row.pending), ...corpus.negatives.filter(row => !row.pending)]) {
    if (references.has(repoKey(row.from)) || references.has(repoKey(row.to))) {
      throw new Error(`reference-only repository cannot be scored: ${row.id}`);
    }
  }
  return pins;
}

function evidenceReader(checkouts) {
  const blobs = new Map();
  return (from, revision, site) => {
    const root = checkouts.get(repoKey(from));
    if (!root || !revision || !sha.test(revision) || site?.revision !== revision || !safeRelative(site.file)) return false;
    const path = site.file.replace(/\/$/, '');
    const key = JSON.stringify([root, revision, path]);
    try {
      if (!blobs.has(key)) {
        const type = git(root, 'cat-file', '-t', `${revision}:${path}`).trim();
        const lines = type === 'blob' ? git(root, 'show', `${revision}:${path}`).split(/\r?\n/) : null;
        const oid = git(root, "rev-parse", "--verify", `${revision}:${path}`).trim();
        blobs.set(key, { type, lines, oid });
      }
      const { type, lines, oid } = blobs.get(key);
      if (site.blob !== undefined && site.blob !== oid) return false;
      // A vendored directory is evidenced by a directory tree, not by a synthetic source line.
      if (site.line == null) return type === 'tree' && site.text === site.file;
      return type === 'blob' && Number.isSafeInteger(site.line) && site.line > 0 &&
        typeof site.text === 'string' && Boolean(site.text.trim()) && !/[\r\n]/.test(site.text) &&
        lines[site.line - 1]?.includes(site.text) === true;
    } catch {
      return false;
    }
  };
}

function matchLevel(row, edge, site) {
  if (repoKey(row.to) === repoKey(edge.to)) return 'exact';
  if (row.match === 'upstream' && repoKey(row.to) === repoKey(site.identity?.upstream ?? edge.upstream)) return 'upstream';
  if (row.match === 'org' && repoId.test(edge.to) && repoKey(edge.to).split('/')[0] === repoKey(row.to)) return 'org';
  return null;
}

export function checkOrg(corpus, org, checkouts, options) {
  const pins = validateCorpus(corpus);
  const policy = resolveCoveragePolicy(corpus, options);
  if (!Array.isArray(org?.repos) || !Array.isArray(org.edges)) throw new Error('scan did not return org repos and edges');
  const scanned = new Map();
  const samples = new Map();
  const failed = new Set((org.unmatched ?? []).filter(row => row.reason === 'scan-failed').map(row => repoKey(row.from)));
  for (const repo of org.repos) {
    const id = repoKey(repo.id);
    if (scanned.has(id)) failed.add(id);
    scanned.set(id, repo.commitSha);
    samples.set(id, repo.observedManifests);
  }
  const atPin = id => pins.has(id) && checkouts.has(id) && !failed.has(id) && scanned.get(id) === pins.get(id);
  // Completion covers every declared scan input, not just scored endpoints.
  // The selected policy decides which reference-only rows remain exempt.
  const unscanned = scannableRepositories(corpus, policy).map(row => repoKey(row.repo)).filter(id => !atPin(id));
  const verify = evidenceReader(checkouts);
  const invalidEvidence = [];
  const siteIsValid = new Map();
  for (const [edgeIndex, edge] of org.edges.entries()) {
    const source = repoKey(edge.from);
    const sites = edge.sites ?? [];
    if (edge.inSet === true && (!atPin(source) || !atPin(repoKey(edge.to)))) {
      invalidEvidence.push({ edgeIndex, from: edge.from, to: edge.to, kind: edge.kind, reason: 'in-set edge has an unverified endpoint' });
    }
    if (!sites.length) invalidEvidence.push({ edgeIndex, from: edge.from, to: edge.to, kind: edge.kind, reason: 'no evidence sites' });
    for (const site of sites) {
      const publisher = site.identity?.source === 'publisher-manifest' ? site.identity.publisher : undefined;
      const target = repoKey(edge.to);
      const publisherValid = site.identity?.source !== 'publisher-manifest' ||
        (typeof publisher?.blob === 'string' && sha.test(publisher.blob) && edge.inSet === true &&
          repoKey(publisher?.repo) === target && atPin(target) && verify(target, pins.get(target), publisher));
      const valid = atPin(source) && verify(source, pins.get(source), site) && publisherValid;
      siteIsValid.set(site, valid);
      if (!valid) invalidEvidence.push({ edgeIndex, from: edge.from, to: edge.to, kind: edge.kind, file: site.file, line: site.line, text: site.text, reason: publisherValid ? 'citation did not resolve at the pinned source' : 'publisher citation did not resolve at the pinned destination' });
    }
  }
  const matched = new Set();
  const relations = corpus.relations.map((row) => {
    const label = { id: row.id, from: row.from, to: row.to, kind: row.kind,
      ...(corpus.scope === 'acceptance' ? { expectedMatch: row.match ?? 'exact' } : {}) };
    if (row.pending) {
      const source = repoKey(row.from);
      const fullCheckoutVerified = policy?.requireFull.some(input => repoKey(input.repo) === source) && atPin(source);
      if (fullCheckoutVerified) return { ...label, status: 'pending',
        reason: 'Full Chromium checkout verified at the published pin; this relation remains pending and is not scored.',
        revision: pins.get(source), publishedPendingReason: row.pending };
      return { ...label, status: 'pending', reason: row.pending, revision: pins.get(source) };
    }
    const expectedTarget = repoKey(row.to);
    const expectsJoin = pins.has(expectedTarget);
    if (expectsJoin && !atPin(expectedTarget)) {
      return { ...label, status: 'missed', reason: 'destination did not scan at its pinned revision' };
    }
    for (const [index, edge] of org.edges.entries()) {
      if (repoKey(edge.from) !== repoKey(row.from) || edge.kind !== row.kind) continue;
      const physicalTarget = repoKey(edge.to);
      // A fork can match an upstream label without turning the upstream checkout
      // into the edge destination. Prove the actual join independently.
      const attribution = row.mode === 'upstream-attribution' && !pins.has(physicalTarget);
      if (!attribution && (expectsJoin || pins.has(physicalTarget)) && (!joined(edge) || !atPin(physicalTarget))) continue;
      if (edge.inSet === true && !atPin(physicalTarget)) continue;
      for (const site of edge.sites ?? []) {
        const match = matchLevel(row, edge, site);
        if (!match || site.identityVerified === false || !siteIsValid.get(site) || site.file.replace(/\/$/, '') !== row.file.replace(/\/$/, '') ||
            (row.line !== undefined && row.line !== site.line) ||
            (row.text !== undefined && !site.text.includes(row.text)) ||
            (row.version !== undefined && row.version !== site.version)) continue;
        matched.add(index);
        return { ...label, status: 'detected', match,
          ...(match !== 'exact' ? { matchedRepo: edge.to } : {}),
          ...(row.mode ? { mode: row.mode, joined: joined(edge) } : {}), evidence: { file: site.file, line: site.line ?? null, text: site.text } };
      }
    }
    return { ...label, status: 'missed' };
  });
  const hasSample = (id, expectedFile) => atPin(id) && Array.isArray(samples.get(id)) && samples.get(id).some(file => {
    if (!safeRelative(file) || (expectedFile && file !== expectedFile)) return false;
    const root = checkouts.get(id);
    try {
      const object = `${pins.get(id)}:${file}`;
      return git(root, 'cat-file', '-t', object).trim() === 'blob' && Boolean(git(root, 'show', object).trim());
    } catch {
      return false;
    }
  });
  const negativeEdges = new Set();
  const negatives = corpus.negatives.map((row) => {
    const label = { id: row.id, from: row.from, to: row.to, ...(row.file ? { file: row.file } : {}) };
    if (row.pending) return { ...label, status: 'pending', hits: 0, reason: row.pending };
    const source = repoKey(row.from), target = repoKey(row.to);
    let unverified = false;
    const hits = org.edges.filter(edge => repoKey(edge.from) === source && (!row.kind || row.kind === edge.kind) &&
      (edge.sites ?? []).some(site => {
        if ((row.file && row.file !== site.file) || !siteIsValid.get(site) || !matchLevel(row, edge, site)) return false;
        if (site.identityVerified === false) {
          unverified = true;
          return false;
        }
        return true;
      }));
    hits.forEach(edge => negativeEdges.add(edge));
    if (hits.length) return { ...label, status: 'hit', hits: hits.length };
    if (unverified) return { ...label, status: 'not evaluated', hits: 0, reason: 'matching declaration has unverified destination identity' };
    if (row.kind !== 'manifest' || !hasSample(source, row.file) || !hasSample(target)) return { ...label, status: 'not evaluated', hits: 0,
      reason: 'a clear negative requires a manifest-scoped case and nonempty dependency manifests observed on both pinned endpoints' };
    return { ...label, status: 'clear', hits: 0 };
  });
  const extraEdges = org.edges.filter((edge, index) => !matched.has(index) && !negativeEdges.has(edge) &&
    edge.sites?.length && edge.sites.every((site) => siteIsValid.get(site))).map(({ from, to, kind, match, sites }) => ({ from, to, kind, match, sites }));
  const repositories = corpus.repositories.map(row => ({
    repo: row.repo, revision: row.revision,
    status: isReferenceOnly(row, policy) ? 'reference-only' : atPin(repoKey(row.repo)) ? 'verified' : 'not verified',
  }));
  const coverage = {
    repositories: repositories.length,
    verified: repositories.filter(row => row.status === 'verified').length,
    referenceOnly: repositories.filter(row => row.status === 'reference-only').length,
    negativesClear: negatives.filter(row => row.status === 'clear').length,
    negativesPending: negatives.filter(row => row.status === 'pending').length,
    negativesNotEvaluated: negatives.filter(row => row.status === 'not evaluated').length,
  };
  return {
    passed: unscanned.length === 0 && invalidEvidence.length === 0 &&
      !relations.some((row) => row.status === 'missed') && !negatives.some((row) => row.status === 'hit' || row.status === 'not evaluated'),
    ...(typeof corpus.id === 'string' ? { corpus: { id: corpus.id, version: corpus.version,
      ...(corpus.scope ? { scope: corpus.scope } : {}) } } : {}),
    repositories,
    ...(policy ? { coveragePolicy: policy } : {}),
    ...(corpus.scope === 'acceptance' ? { coverage } : {}),
    summary: {
      measurable: relations.filter((row) => row.status !== 'pending').length,
      detected: relations.filter((row) => row.status === 'detected').length,
      pending: relations.filter((row) => row.status === 'pending').length,
      negatives: negatives.length, negativeHits: negatives.filter((row) => row.status === 'hit').length,
      ...(negatives.some(row => row.status === 'pending' || row.status === 'not evaluated') ? {
        negativeUnevaluated: negatives.filter(row => row.status === 'pending' || row.status === 'not evaluated').length,
      } : {}),
      invalidEvidence: invalidEvidence.length, extraEdges: extraEdges.length,
    },
    relations, negatives, invalidEvidence, unscanned, extraEdges,
  };
}

function markdown(report) {
  const { summary: s } = report;
  const scope = report.corpus?.scope;
  const title = scope === 'smoke' ? 'smoke test' : scope === 'acceptance' ? 'acceptance' : 'replay';
  return [`# Organization dependency ${title}`, '',
    ...(report.acceptanceProblems ?? []).map(problem => `- ${flat(problem)}`),
    `**${report.passed ? 'PASS' : 'FAIL'}** · ${s.detected}/${s.measurable} measurable · ${s.pending} pending · ${s.negativeHits}/${s.negatives - (s.negativeUnevaluated ?? 0)} negative hits${s.negativeUnevaluated ? ` · ${s.negativeUnevaluated} negatives not evaluated` : ''} · ${s.invalidEvidence} invalid citations · ${s.extraEdges} extra edges`, '',
    ...(report.coveragePolicy ? [`Coverage policy: ${report.coveragePolicy.id} (${report.coveragePolicy.sha256})`] : []),
    ...(report.coverage ? [
      `Repositories: ${report.coverage.verified}/${report.coverage.repositories} verified (${report.coverage.referenceOnly} reference-only)`,
      `Negative controls: ${report.coverage.negativesClear} clear · ${report.coverage.negativesPending} pending · ${report.coverage.negativesNotEvaluated} not evaluated · ${s.negativeHits} hits`,
      '',
    ] : []),
    '| Case | From → To | Result | Match | Evidence |',
    '| --- | --- | --- | --- | --- |',
    ...[...report.relations, ...report.negatives].map((row) => `| ${flat(row.id)} | ${flat(row.from)} → ${flat(row.to)} | ${row.status} | ${row.match ?? row.expectedMatch ?? ''} | ${flat(row.evidence ? `${row.evidence.file}${row.evidence.line ? `:${row.evidence.line}` : ''}` : row.reason)} |`),
    '', ...(report.corpus ? [`Corpus: ${flat(report.corpus.id)} (schema ${report.corpus.version})`, ''] : []),
    ...(report.unscanned.length ? [`Unscanned or wrong revision: ${report.unscanned.map(flat).join(', ')}`, ''] : []),
    '## Invalid citations', '', ...report.invalidEvidence.map((x) => `- ${flat(x.from)} → ${flat(x.to)}: ${flat(x.file)}:${flat(x.line)} ${x.reason}`),
    '', '## Extra edges for review', '', ...report.extraEdges.map((x) => `- ${flat(x.from)} → ${flat(x.to)} (${flat(x.kind)})`), '',
  ].join('\n');
}

export function run(corpus, directory, outputPrefix, expectedMembership, options) {
  validateAcceptanceInput(corpus, expectedMembership);
  const policy = resolveCoveragePolicy(corpus, options);
  const root = realpathSync(directory);
  const checkouts = new Map();
  const repositories = [];
  for (const row of scannableRepositories(corpus, policy)) {
    const candidate = resolve(root, row.checkout ?? row.repo);
    if (!existsSync(candidate)) continue;
    const checkout = realpathSync(candidate);
    const inside = relative(root, checkout);
    if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) throw new Error('checkout must be within clone directory');
    try {
      assertFullWorktree(checkout, row.revision);
    } catch (error) {
      console.error(`skipping ${row.repo}: ${error.message}`);
      continue;
    }
    checkouts.set(repoKey(row.repo), checkout);
    repositories.push({ repo: row.repo, checkout, revision: row.revision });
  }
  const temp = mkdtempSync(join(tmpdir(), 'infra-org-golden-'));
  try {
    const inventoryPath = join(temp, 'inventory.json');
    const scanPath = join(temp, 'scan.json');
    writeFileSync(inventoryPath, JSON.stringify({ version: 1, organization: 'Golden corpus', repositories, dependencyMap: corpus.dependencyMap }));
    if (repositories.length) {
      execFileSync(process.execPath, [fileURLToPath(new URL('../../infra-lens/bin/infra-lens.mjs', import.meta.url)),
        'scan-org', '--inventory', inventoryPath, '--out', scanPath], { stdio: ['ignore', 'inherit', 'inherit'] });
    }
    const org = repositories.length ? JSON.parse(readFileSync(scanPath, 'utf8')).org : { repos: [], edges: [] };
    const report = checkOrg(corpus, org, checkouts, options);
    if (corpus.scope === 'acceptance') {
      report.acceptanceProblems = report.relations.some(row => row.match === 'org' || row.match === 'upstream')
        ? [] : ['No non-exact match was verified in the frozen acceptance corpus.'];
      report.passed &&= report.acceptanceProblems.length === 0;
    }
    writeFileSync(`${outputPrefix}.json`, JSON.stringify(report, null, 2) + '\n');
    writeFileSync(`${outputPrefix}.md`, markdown(report));
    return report.passed ? 0 : 1;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [dataset, cloneDirectory, outputPrefix, ...extra] = process.argv.slice(2);
    const publishedV2 = extra.includes('--published-v2');
    const membership = extra.filter(arg => arg !== '--published-v2');
    if (!dataset || !cloneDirectory || !outputPrefix ||
        extra.length - membership.length > 1 ||
        (membership.length && (membership.length !== 2 || membership[0] !== '--expected-membership'))) throw new Error(
      'usage: node scripts/golden-regression/check-org.mjs <corpus.json> <clone-directory> <output-prefix> [--expected-membership <file.json>] [--published-v2]');
    const corpus = JSON.parse(readFileSync(dataset, 'utf8'));
    const expected = membership.length ? JSON.parse(readFileSync(membership[1], 'utf8')) : undefined;
    process.exitCode = run(corpus, cloneDirectory, outputPrefix, expected, { publishedV2 });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
