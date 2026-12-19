import assert from "node:assert/strict";
import { by, catalog, hash, oid, snapshot, timestamp, unique } from "./baseline.mjs";
import { readPin } from "./adapters.mjs";

const prKey = x => x.repo + "#" + x.number;
const branchKey = x => x.repo + "@" + x.branch;
const only = pins => pins.size === 1 ? [...pins][0] : null;

function checkReceipt(r, cut, asOf) {
  assert.equal(r.url, "https://github.com/" + r.repo + "/pull/" + r.number);
  for (const value of [r.cut, r.refTip, r.nextCommit, r.head, r.base, r.merge]) oid(value);
  if (cut) assert.equal(r.cut, cut, "different request-time commit");
  assert.equal(r.parents[0], r.base, "merge parent is not the base");
  assert(r.parents.length === 1 || r.parents.length === 2 && r.parents[1] === r.head);
  assert(timestamp(r.openedAt) > asOf && timestamp(r.mergedAt) >= r.openedAt);
  assert(timestamp(r.nextAt) > asOf && timestamp(r.committedAt) >= r.nextAt && r.committedAt <= r.mergedAt);
  assert(r.changes.length <= r.changedFiles);
  unique(r.changes, x => x.path);
}

// Titles and change counts describe the PR. Only the selected, changed file
// lines below can establish an observed before/after toolchain pair.
function changedPins(r, adapter, paths, cite) {
  const evidence = [], old = new Set(), current = new Set(), covered = new Set();
  const collect = (path, part, commit) => {
    oid(part.blob);
    const pins = new Set();
    for (const [line, text] of part.lines) {
      assert(Number.isSafeInteger(line) && line > 0 && typeof text === "string" && text.trim());
      evidence.push(cite("file", {repo: r.repo, branch: r.branch, commit, path, blob: part.blob, line, text}));
      const pin = readPin(adapter, path, text);
      if (pin) pins.add(pin);
    }
    return only(pins);
  };
  for (const {path, before, after} of r.changes) {
    assert.notEqual(before.blob, after.blob);
    const a = collect(path, before, r.base);
    const b = collect(path, after, r.merge);
    if (a && b && a !== b && paths.has(path)) {
      old.add(a);
      current.add(b);
      covered.add(path);
    }
  }
  for (const file of r.unchanged ?? []) {
    for (const commit of [r.base, r.merge]) collect(file.path, file, commit);
  }
  const complete = covered.size === paths.size && old.size === 1 && current.size === 1;
  return {before: complete ? only(old) : null, after: complete ? only(current) : null, evidence};
}

export function compare(baseline, key, history) {
  assert.equal(baseline.mode, "proposed");
  assert.equal(history.schema, 1);
  assert.equal(key.schema, 1);
  assert.equal(hash(key.body), key.bodySha256, "changed answer key");
  assert(["calibration", "checklist"].includes(key.kind));
  const {cite, all} = catalog();
  const receipts = unique(history.receipts, prKey);
  const supplemental = unique(history.supplemental.map(s => snapshot(s, baseline.asOf, cite)), branchKey);
  const items = unique(key.items, prKey);
  unique(key.items, row => row.line);
  assert(items.size && [...receipts.keys()].every(k => items.has(k)), "receipt outside answer key");
  const supplementalEvidence = all();
  const comparisons = [];
  for (const item of [...items.values()].sort(by(r => r.line))) {
    const {repo, branch, type, target, number, line} = item;
    const text = key.body.split(/\r?\n/)[line - 1];
    assert(text && (type === "changelog" ? target === null : type === "toolchain" && text.includes(target)));
    if (key.kind === "checklist") {
      assert(text.startsWith("- [x] ") && text.includes(branch), "checklist branch");
      assert([...text.matchAll(/(?:#|\/pull\/)(\d+)\b/g)].some(m => Number(m[1]) === number), "checklist PR");
      assert(key.url.startsWith("https://github.com/" + repo + "/issues/") || text.includes(repo), "checklist repo");
    }
    const answer = cite("answer", {url: key.url, updatedAt: key.updatedAt, sha256: key.bodySha256, line, text});
    const expected = {branch, target, line};
    const node = baseline.nodes.find(n => branchKey(n) === branchKey(item) && n.type === type);
    const inferred = node?.status === "differs";
    const receipt = receipts.get(prKey(item));
    if (!receipt) {
      comparisons.push({repo, number, type, expected, inferred, status: "unknown", evidence: [answer],
        reason: "missing_receipt", need: "Pin PR metadata, merge ancestry and both sides of the diff."});
      continue;
    }
    const r = {...receipt, changes: [...receipt.changes].sort(by(c => c.path))};
    const actual = baseline.nodes.find(n => branchKey(n) === branchKey(r));
    const extra = supplemental.get(branchKey(r));
    const cut = actual?.base ?? extra?.commit;
    checkReceipt(r, cut, baseline.asOf);
    const pr = cite("pull_request", {repo, number, url: r.url, branch: r.branch, head: r.head,
      base: r.base, merge: r.merge, parents: r.parents, mergedAt: r.mergedAt});
    const pins = (actual?.facts ?? extra?.facts ?? []).filter(f => f.kind === "toolchain");
    const paths = new Set(pins.map(f => (baseline.evidence[f.evidence] ?? supplementalEvidence[f.evidence]).path));
    const diff = changedPins(r, actual?.adapter ?? extra?.adapter, paths, cite);
    const conflicts = [];
    if (branch !== r.branch) conflicts.push("branch_mismatch");
    if (target !== null && diff.after && target !== diff.after) conflicts.push("target_mismatch");
    if (inferred && node.target !== target) conflicts.push("request_mismatch");
    const documented = type === "changelog" && r.changes.length > 0 &&
      r.changes.every(c => /changelog/i.test(c.path) && c.after.lines.length > 0);
    const verified = cut && (documented || type === "toolchain" && diff.after &&
      only(new Set(pins.map(f => f.value))) === diff.before);
    const status = conflicts.length ? "conflict" : !verified ? "unknown" : !inferred ? "omitted" : "matched";
    const gap = {
      conflict: ["conflicting_evidence", "Reconcile the stated branch and target with the pinned diff."],
      omitted: type === "changelog"
        ? ["documentation_not_requested", "Supply a pre-request rule for which release notes must change."]
        : ["outside_proposed_scope", "Provide a pre-request coordination policy for this branch."],
      unknown: ["incomplete_diff", "Verify the request-time pins and all relevant base and merge lines."],
    }[status];
    comparisons.push({...r, type, expected, inferred, status, conflicts, before: diff.before, after: diff.after,
      downstreamRelease: null, ...(gap && {reason: gap[0], need: gap[1]}),
      evidence: [answer, pr, ...(actual?.evidence ?? []), ...(extra ? [extra.base, ...extra.facts.map(f => f.evidence)] : []),
        ...diff.evidence]});
  }
  const outsideKey = baseline.nodes.filter(n => n.status === "differs" &&
    !key.items.some(i => branchKey(i) === branchKey(n) && i.type === n.type)).map(n => n.id);
  const summary = {outsideKey, total: comparisons.length, matched: comparisons.filter(c => c.status === "matched").length,
    conflicts: comparisons.filter(c => c.status === "conflict").length,
    notInferred: comparisons.filter(c => !c.inferred).length,
    unknown: comparisons.filter(c => c.status === "unknown").length};
  const coverage = summary.matched === summary.total && !outsideKey.length && baseline.coverage === "observed"
    ? "observed" : "partial";
  return {schema: 1, mode: "retrospective", kind: key.kind, coverage, baseline, nodes: baseline.nodes, edges: [],
    comparisons, summary, evidence: {...baseline.evidence, ...all()}};
}
