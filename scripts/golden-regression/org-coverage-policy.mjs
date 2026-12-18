import { createHash } from 'node:crypto';

const v2 = 'golden-32-v2';
const chromium = 'chromium/chromium';
const revision = '0e373515f153550e0fecece02c3d7a90e01ad019';

export function resolveCoveragePolicy(corpus, { publishedV2 = false } = {}) {
  if (corpus.id !== v2) {
    if (publishedV2) throw new Error('--published-v2 requires the golden-32-v2 corpus');
    return null;
  }
  const row = corpus.repositories.find(input => input.repo === chromium);
  if (row?.revision !== revision || row.referenceOnly !== true) {
    throw new Error('golden-32-v2 coverage requires Chromium at the published reference pin');
  }
  const definition = {
    id: publishedV2 ? 'golden-32-v2-published-v1' : 'golden-32-v2-full-chromium-v1',
    corpus: v2,
    requireFull: publishedV2 ? [] : [{ repo: chromium, revision }],
  };
  return { ...definition, sha256: createHash('sha256').update(JSON.stringify(definition)).digest('hex') };
}

export function isReferenceOnly(row, policy) {
  return row.referenceOnly === true &&
    !policy?.requireFull.some(expected => expected.repo === row.repo && expected.revision === row.revision);
}
