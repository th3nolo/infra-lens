// The expected inventory comes from a separately reviewed, immutable source.
const key = value => value.toLowerCase();

export function validateMembership(corpus, expected) {
  if (corpus.scope !== undefined && !['smoke', 'acceptance'].includes(corpus.scope)) {
    throw new Error('invalid organization corpus scope');
  }
  if (corpus.scope === 'acceptance' && expected === undefined) {
    throw new Error('acceptance requires a separate frozen membership file');
  }
  if (expected === undefined) return;
  if (corpus.scope !== 'acceptance' || typeof corpus.id !== 'string' || !corpus.id ||
      expected?.version !== 1 || expected.corpusId !== corpus.id) {
    throw new Error('frozen membership must identify this acceptance corpus');
  }

  const identityEntries = map => map === undefined ? null :
    [map.schemaVersion, Object.entries(map.entries ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([name, value]) => [name, value.repo, value.upstream ?? null])];
  if (JSON.stringify(identityEntries(corpus.dependencyMap)) !== JSON.stringify(identityEntries(expected.dependencyMap))) {
    throw new Error('frozen dependency identity map differs');
  }

  const fields = {
    repositories: row => [row.revision, row.referenceOnly === true],
    relations: row => [key(row.from), key(row.to), row.kind ?? null, row.match ?? 'exact', Boolean(row.pending), row.mode ?? null,
      row.file ?? null, row.line ?? null, row.text ?? null, row.version ?? null],
    negatives: row => [key(row.from), key(row.to), row.kind ?? null, row.match ?? 'exact', Boolean(row.pending), row.file ?? null],
  };
  const failures = [];
  for (const [section, identity] of Object.entries(fields)) {
    const rowId = row => section === 'repositories' ? key(row.repo) : row.id;
    if (!Array.isArray(expected[section]) || !expected[section].length) {
      throw new Error(`missing frozen membership section: ${section}`);
    }
    const actual = new Map(corpus[section].map(row => [rowId(row), JSON.stringify(identity(row))]));
    const seen = new Set();
    for (const row of expected[section]) {
      const id = rowId(row);
      if (typeof id !== 'string' || !id || seen.has(id)) throw new Error(`invalid frozen ${section} member: ${id}`);
      seen.add(id);
      if (!actual.has(id)) failures.push(`missing ${section}: ${id}`);
      else if (actual.get(id) !== JSON.stringify(identity(row))) failures.push(`changed ${section}: ${id}`);
    }
    for (const id of actual.keys()) if (!seen.has(id)) failures.push(`unexpected ${section}: ${id}`);
  }
  const pins = new Set(corpus.repositories.map(row => key(row.repo)));
  for (const row of [...corpus.relations, ...corpus.negatives]) {
    if (!pins.has(key(row.from)) && !pins.has(key(row.to))) failures.push(`no inventoried endpoint: ${row.id}`);
  }
  if (failures.length) throw new Error(`frozen membership mismatch: ${failures.join('; ')}`);
}
