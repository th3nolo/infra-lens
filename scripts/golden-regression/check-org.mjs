import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const repoId = /^[a-z\d_.-]+\/[a-z\d_.-]+$/i;
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const repoKey = (id) => String(id).toLowerCase();
const flat = (value) => String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
const git = (root, ...args) => execFileSync('git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', '-C', root, ...args], {
  encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 15_000,
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const safeRelative = (s) => typeof s === 'string' && s !== '' && !s.includes('\\') && !s.includes('\0') &&
  !isAbsolute(s) && s.replace(/\/$/, '').split('/').every((part) => part && part !== '.' && part !== '..' && part !== '.git');

export function validateCorpus(corpus) {
  if (corpus?.version !== 1 || !Array.isArray(corpus.repositories) || !Array.isArray(corpus.relations) ||
      !Array.isArray(corpus.negatives) || !corpus.relations.some((row) => row && !row.pending)) {
    throw new Error('expected a nonempty version 1 dependency corpus');
  }
  const pins = new Map();
  const references = new Set();
  for (const { repo, revision, checkout, referenceOnly } of corpus.repositories) {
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
    if (typeof row.id !== 'string' || !row.id || ids.has(row.id) || !pins.has(repoKey(row.from)) ||
        typeof row.to !== 'string' || !row.to || /[\r\n\0]/.test(row.to)) {
      throw new Error(`invalid or duplicate corpus case: ${row.id}`);
    }
    ids.add(row.id);
  }
  for (const row of corpus.relations) {
    if (row.pending !== undefined && (typeof row.pending !== 'string' || !row.pending)) throw new Error(`invalid pending reason: ${row.id}`);
    if (!row.pending && (typeof row.kind !== 'string' || !row.kind || !safeRelative(row.file) ||
      (row.line !== undefined && (!Number.isSafeInteger(row.line) || row.line < 1)) ||
      (row.text !== undefined && (typeof row.text !== 'string' || !row.text.trim())) ||
      !['exact', 'org', 'upstream'].includes(row.match ?? 'exact'))) throw new Error(`invalid expected evidence: ${row.id}`);
  }
  for (const row of [...corpus.relations.filter(row => !row.pending), ...corpus.negatives]) {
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

export function checkOrg(corpus, org, checkouts) {
  const pins = validateCorpus(corpus);
  if (!Array.isArray(org?.repos) || !Array.isArray(org.edges)) throw new Error('scan did not return org repos and edges');
  const scanned = new Map();
  const failed = new Set((org.unmatched ?? []).filter(row => row.reason === 'scan-failed').map(row => repoKey(row.from)));
  for (const repo of org.repos) {
    const id = repoKey(repo.id);
    if (scanned.has(id)) failed.add(id);
    scanned.set(id, repo.commitSha);
  }
  const atPin = id => pins.has(id) && checkouts.has(id) && !failed.has(id) && scanned.get(id) === pins.get(id);
  // A corpus-listed destination is an intended join, not merely a name
  // found in the consumer. Unlisted destinations still support external checks.
  const needed = new Set([...corpus.relations.filter(row => !row.pending), ...corpus.negatives].flatMap(row => {
    const to = repoKey(row.to);
    return pins.has(to) ? [repoKey(row.from), to] : [repoKey(row.from)];
  }));
  const unscanned = [...needed].filter(id => !atPin(id));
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
    const label = { id: row.id, from: row.from, to: row.to, kind: row.kind };
    if (row.pending) return { ...label, status: 'pending', reason: row.pending,
      revision: pins.get(repoKey(row.from)) };
    const expectedTarget = repoKey(row.to);
    const expectsJoin = pins.has(expectedTarget);
    if (expectsJoin && !atPin(expectedTarget)) {
      return { ...label, status: 'missed', reason: 'destination did not scan at its pinned revision' };
    }
    for (const [index, edge] of org.edges.entries()) {
      if (repoKey(edge.from) !== repoKey(row.from) || edge.kind !== row.kind) continue;
      if (expectsJoin && (edge.inSet !== true || repoKey(edge.to) !== expectedTarget)) continue;
      if (edge.inSet === true && !atPin(repoKey(edge.to))) continue;
      for (const site of edge.sites ?? []) {
        const match = matchLevel(row, edge, site);
        if (!match || !siteIsValid.get(site) || site.file.replace(/\/$/, '') !== row.file.replace(/\/$/, '') ||
            (row.line !== undefined && row.line !== site.line) ||
            (row.text !== undefined && !site.text.includes(row.text)) ||
            (row.version !== undefined && row.version !== site.version)) continue;
        matched.add(index);
        return { ...label, status: 'detected', match, evidence: { file: site.file, line: site.line ?? null, text: site.text } };
      }
    }
    return { ...label, status: 'missed' };
  });
  const negativeEdges = new Set();
  const negatives = corpus.negatives.map((row) => {
    const hits = org.edges.filter((edge) => repoKey(edge.from) === repoKey(row.from) &&
      (!row.kind || row.kind === edge.kind) &&
      (repoKey(row.to) === repoKey(edge.to) || repoKey(row.to) === repoKey(edge.upstream) ||
      edge.sites?.some((site) => repoKey(row.to) === repoKey(site.identity?.upstream))));
    hits.forEach((edge) => negativeEdges.add(edge));
    const unavailable = unscanned.includes(repoKey(row.from)) || unscanned.includes(repoKey(row.to));
    const status = hits.length ? 'hit' : unavailable ? 'not evaluated' : 'clear';
    return { id: row.id, from: row.from, to: row.to, status, hits: hits.length };
  });
  const extraEdges = org.edges.filter((edge, index) => !matched.has(index) && !negativeEdges.has(edge) &&
    edge.sites?.length && edge.sites.every((site) => siteIsValid.get(site))).map(({ from, to, kind, match, sites }) => ({ from, to, kind, match, sites }));
  return {
    passed: unscanned.length === 0 && invalidEvidence.length === 0 &&
      !relations.some((row) => row.status === 'missed') && !negatives.some((row) => row.status === 'hit'),
    ...(typeof corpus.id === 'string' ? { corpus: { id: corpus.id, version: corpus.version } } : {}),
    repositories: corpus.repositories.map(row => ({
      repo: row.repo, revision: row.revision,
      status: row.referenceOnly ? 'reference-only' : atPin(repoKey(row.repo)) ? 'verified' : 'not verified',
    })),
    summary: {
      measurable: relations.filter((row) => row.status !== 'pending').length,
      detected: relations.filter((row) => row.status === 'detected').length,
      pending: relations.filter((row) => row.status === 'pending').length,
      negatives: negatives.length, negativeHits: negatives.filter((row) => row.status === 'hit').length,
      invalidEvidence: invalidEvidence.length, extraEdges: extraEdges.length,
    },
    relations, negatives, invalidEvidence, unscanned, extraEdges,
  };
}

function markdown(report) {
  const { summary: s } = report;
  return ['# Organization dependency acceptance', '',
    `**${report.passed ? 'PASS' : 'FAIL'}** · ${s.detected}/${s.measurable} measurable · ${s.pending} pending · ${s.negativeHits}/${s.negatives} negative hits · ${s.invalidEvidence} invalid citations · ${s.extraEdges} extra edges`, '',
    '| Case | From → To | Result | Match | Evidence |',
    '| --- | --- | --- | --- | --- |',
    ...[...report.relations, ...report.negatives].map((row) => `| ${flat(row.id)} | ${flat(row.from)} → ${flat(row.to)} | ${row.status} | ${row.match ?? ''} | ${flat(row.evidence ? `${row.evidence.file}${row.evidence.line ? `:${row.evidence.line}` : ''}` : row.reason)} |`),
    '', ...(report.corpus ? [`Corpus: ${flat(report.corpus.id)} (schema ${report.corpus.version})`, ''] : []),
    ...(report.unscanned.length ? [`Unscanned or wrong revision: ${report.unscanned.map(flat).join(', ')}`, ''] : []),
    '## Invalid citations', '', ...report.invalidEvidence.map((x) => `- ${flat(x.from)} → ${flat(x.to)}: ${flat(x.file)}:${flat(x.line)} ${x.reason}`),
    '', '## Extra edges for review', '', ...report.extraEdges.map((x) => `- ${flat(x.from)} → ${flat(x.to)} (${flat(x.kind)})`), '',
  ].join('\n');
}

export function run(corpus, directory, outputPrefix) {
  validateCorpus(corpus);
  const root = realpathSync(directory);
  const checkouts = new Map();
  const repositories = [];
  for (const row of corpus.repositories) {
    if (row.referenceOnly) continue;
    const candidate = resolve(root, row.checkout ?? row.repo);
    if (!existsSync(candidate)) continue;
    const checkout = realpathSync(candidate);
    const inside = relative(root, checkout);
    if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) throw new Error('checkout must be within clone directory');
    try {
      if (realpathSync(git(checkout, 'rev-parse', '--show-toplevel').trim()) !== checkout ||
          git(checkout, 'rev-parse', 'HEAD').trim() !== row.revision ||
          git(checkout, 'status', '--porcelain', '--untracked-files=all').trim()) continue;
    } catch {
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
    const report = checkOrg(corpus, org, checkouts);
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
    if (!dataset || !cloneDirectory || !outputPrefix || extra.length) throw new Error(
      'usage: node scripts/golden-regression/check-org.mjs <corpus.json> <clone-directory> <output-prefix>');
    process.exitCode = run(JSON.parse(readFileSync(dataset, 'utf8')), cloneDirectory, outputPrefix);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
