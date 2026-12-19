import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspect } from "./adapters.mjs";

export const hash = text => createHash("sha256").update(text).digest("hex");
export const by = key => (a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
export const oid = value => assert.match(value, /^[0-9a-f]{40}$/);
export function timestamp(value) {
  assert.match(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(new Date(value).toISOString(), value.replace("Z", ".000Z"));
  return value;
}
function fields(row, names) {
  assert.deepEqual(Object.keys(row).sort(), names.split(" ").sort(), "unexpected or missing input fields");
}
export function unique(rows, key) {
  const result = new Map();
  for (const row of rows) {
    const id = key(row);
    assert(!result.has(id), "ambiguous duplicate " + id);
    result.set(id, row);
  }
  return result;
}
const subject = s => s.repo + "@" + s.branch;
const validSubject = id => assert.match(id, /^[\w.-]+\/[\w.-]+@[\w./-]+$/);
const sorted = rows => [...new Set(rows)].sort();

// Every observation refers to a typed, immutable source, independent of array position.
export function catalog() {
  const entries = new Map();
  return {
    cite(kind, data) {
      const record = {kind, ...data};
      const id = kind + "-" + hash(JSON.stringify(record)).slice(0, 24);
      if (entries.has(id)) assert.deepEqual(entries.get(id), record);
      entries.set(id, record);
      return id;
    },
    all: () => Object.fromEntries([...entries].sort(by(([id]) => id))),
  };
}

export function snapshot(input, asOf, cite) {
  fields(input, "repo branch commit committedAt adapter files tags");
  const {repo, branch, commit, committedAt, adapter} = input;
  validSubject(subject(input));
  oid(commit);
  assert(timestamp(committedAt) <= asOf, "snapshot after cutoff");
  assert.match(adapter, /^[\w.-]+$/);
  const base = cite("commit", {repo, branch, commit, committedAt});
  const files = [...unique(input.files, f => f.path).values()].sort(by(f => f.path)).map(file => {
    fields(file, "path blob lines");
    const {path, blob} = file;
    oid(blob);
    assert(path && !path.split("/").some(c => ["", ".", "..", ".git"].includes(c)));
    const lines = [...unique(file.lines, row => row[0]).values()].sort(by(row => row[0])).map(row => {
      const [line, text] = row;
      assert(row.length === 2 && Number.isSafeInteger(line) && line > 0 && typeof text === "string" && !/[\r\n]/.test(text));
      return {line, text, id: cite("file", {repo, branch, commit, path, blob, line, text})};
    });
    return {path, lines};
  });
  const tags = [...unique(input.tags, t => t.tag).values()].sort(by(t => t.tag)).map(t => {
    fields(t, "tag object commit taggedAt");
    oid(t.object);
    oid(t.commit);
    assert.match(t.tag, /^[\w.+-]+$/);
    assert(timestamp(t.taggedAt) <= asOf, "tag after cutoff");
    return {tag: t.tag, id: cite("ancestor_tag", {repo, branch, at: commit, tag: t.tag,
      object: t.object, commit: t.commit, taggedAt: t.taggedAt})};
  });
  return {repo, branch, commit, adapter, base, files, tags, ...inspect(adapter, files)};
}

// This is an explicitly reviewed policy citation, not an instruction parser.
// A publisher link alone cannot authorize a target or establish a prerequisite.
function approved(policy, inventory, requests) {
  const publishers = new Map();
  for (const clause of policy.coordination) {
    fields(clause, "subject path lines");
    const doc = inventory.get(clause.subject)?.files.find(f => f.path === clause.path);
    if (!doc || !requests.has(clause.subject)) continue;
    const lines = clause.lines.map(n => doc.lines.find(l => l.line === n));
    if (!lines.length || lines.some(l => !l)) continue;
    for (const site of lines) {
      for (const match of site.text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?=\))/g)) {
        const repo = match[1];
        publishers.set(repo, sorted([...(publishers.get(repo) ?? []), ...lines.map(l => l.id)]));
      }
    }
  }
  return publishers;
}

function coordinate(inventory, requests, publishers) {
  const candidates = new Map();
  for (const [id, seeds] of requests) {
    const source = inventory.get(id);
    if (!source?.complete) continue;
    for (const dep of source.facts.filter(f => f.kind === "requires" && f.root === ".")) {
      if (source.facts.some(f => f.kind === "local_replacement" && f.root === dep.root && f.value === dep.value)) continue;
      const matches = [];
      for (const dest of inventory.values()) {
        if (!publishers.has(dest.repo) || dest.adapter !== source.adapter) continue;
        const name = dest.facts.find(f => f.kind === "package" && f.root === "." && f.value === dep.value);
        const tag = dest.tags.find(t => t.tag === dep.version);
        if (name && tag) matches.push({dest, name, tag});
      }
      for (const {dest, name, tag} of matches) {
        const key = subject(dest);
        const entries = candidates.get(key) ?? [];
        for (const seed of seeds) entries.push({source: id, target: seed.target, ambiguous: matches.length !== 1,
          evidence: [seed.id, dep.evidence, name.evidence, tag.id, ...publishers.get(dest.repo)]});
        candidates.set(key, entries);
      }
    }
  }
  return candidates;
}

function classify(branch, targets, ambiguous) {
  if (!branch) return ["unknown", "missing_branch", "Pin the requested branch at the cutoff."];
  if (!branch.supported) return ["unsupported", "unsupported_adapter", "Provide an adapter with cited toolchain semantics."];
  if (ambiguous) return ["unknown", "ambiguous_publisher", "Disambiguate the tagged publisher branches."];
  if (targets.length > 1) return ["unknown", "conflicting_targets", "Reconcile the explicit targets."];
  if (!targets.length) return ["unknown", "no_scope", "Supply a request or reviewed mapping, direct requirement and ancestor tag."];
  if (!branch.complete) return ["unknown", "missing_observation", "Supply complete manifest, selector and configuration evidence."];
  if (branch.pins.length !== 1) return ["unknown", "conflicting_pins", "Resolve conflicting toolchain observations."];
  return branch.pins[0] === targets[0] ? ["satisfied", "already_pinned"] : ["differs", "pin_differs"];
}

export function proposed(input) {
  fields(input, "schema asOf policy inventory");
  const {schema, policy, asOf} = input;
  assert.equal(schema, 1);
  fields(policy, "version requests coordination");
  assert.equal(policy.version, 1);
  timestamp(asOf);
  const {cite, all} = catalog();
  const inventory = unique(input.inventory.map(s => snapshot(s, asOf, cite)), subject);
  const requests = new Map();
  for (const row of policy.requests) {
    fields(row, "subject target");
    validSubject(row.subject);
    assert.match(row.target, /^\d+\.\d+(?:\.\d+)?$/, "explicit target required");
    const entries = requests.get(row.subject) ?? [];
    const id = cite("request", {version: policy.version, subject: row.subject, target: row.target});
    entries.push({target: row.target, id});
    requests.set(row.subject, entries);
  }
  assert(requests.size, "explicit request required");
  const publishers = approved(policy, inventory, requests);
  const candidates = coordinate(inventory, requests, publishers);
  const nodes = sorted([...requests.keys(), ...inventory.keys()]).map(key => {
    const branch = inventory.get(key);
    const direct = requests.get(key) ?? [];
    const links = candidates.get(key) ?? [];
    const targets = sorted([...direct, ...links].map(r => r.target));
    const ambiguous = links.some(l => l.ambiguous);
    const facts = branch?.facts ?? [];
    const pins = sorted(facts.filter(f => f.kind === "toolchain").map(f => f.value));
    const [status, reason, need] = classify(branch && {...branch, pins}, targets, ambiguous);
    const [repo, name] = key.split("@");
    return {
      id: "toolchain:" + key, type: "toolchain", label: key, repo, branch: name, base: branch?.commit ?? null,
      adapter: branch?.adapter ?? null, current: branch?.complete && pins.length === 1 ? pins[0] : null,
      target: !ambiguous && targets.length === 1 ? targets[0] : null, status, reason, ...(need && {need}),
      basis: direct.length ? "request" : links.length && !ambiguous ? "coordinate" : "unknown",
      sources: sorted(links.map(l => l.source)), facts,
      evidence: sorted([...(branch ? [branch.base] : []), ...facts.map(f => f.evidence),
        ...direct.map(d => d.id), ...links.flatMap(l => l.evidence)]),
      effectiveEnvironment: null, downstreamRelease: null,
    };
  });
  const coverage = nodes.every(n => n.status === "unsupported") ? "unsupported" :
    nodes.some(n => n.need) ? "partial" : "observed";
  return {schema, policyVersion: policy.version, asOf, mode: "proposed", coverage, nodes, edges: [], evidence: all(),
    gaps: [
      {code: "pr_state_unobserved", need: "Verify independent PR receipts in retrospective mode."},
      {code: "environment_unobserved", need: "Pin actual toolchain execution for each target and profile."},
      {code: "downstream_unobserved", need: "Provide separate release or deployment receipts."},
    ]};
}
