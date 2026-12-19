import assert from "node:assert/strict";

/**
 * A build is an independently supplied expectation, never inferred from the first receipt.
 * @typedef {{target:string, buildUid:string, objectDigest:string, artifactDigest:string,
 *   packageDigest?:string}} Build
 * @typedef {{repository:string, revision:string, file:string, blob:string, platform:string,
 *   configDigest:string, target:string, buildUid:string, artifactDigest:string}} Identity
 * @typedef {{identity:Identity, kind:"synthetic"|"captured", stage:"compile"|"link"|"package"|"ship",
 *   outcome:string, subjectDigest:string, evidenceDigest:string, location:string}} Receipt
 * @typedef {{status:"observed"|"simulated"|"unknown"|"conflict", outcome?:string,
 *   reason?:string, proofs:Omit<Receipt,"identity"|"kind">[]}} Observation
 * @typedef {{build:{identity:Identity,objectDigest:string,packageDigest:string|null}|null,
 *   stages:Record<Receipt["stage"],Observation>, conflicts:string[],
 *   sourceIn:Record<"artifact"|"package"|"shipment","observed"|"simulated"|"conflict"|"unverified">}} Measured
 */

const outcomes = {
  compile: ["compiled", "not_compiled"],
  link: ["retained", "discarded"],
  package: ["included", "omitted"],
  ship: ["shipped", "withheld"],
};
const digest = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const text = s => typeof s === "string" && !!s.trim();
const key = row => JSON.stringify(row);
const compare = (a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

function observation(proofs, kind) {
  const unique = [...new Map(proofs.map(p => [key(p), p])).values()].sort(compare);
  if (!unique.length) return { status: "unknown", reason: "missing_receipt", proofs: [] };
  const values = new Set(unique.map(p => p.outcome));
  if (values.size > 1) return { status: "conflict", reason: "conflicting_receipts", proofs: unique };
  return { status: kind === "captured" ? "observed" : "simulated", outcome: unique[0].outcome, proofs: unique };
}

function membership(stages, limit, contradiction) {
  const required = Object.keys(outcomes).slice(0, limit);
  if (contradiction || required.some(k => stages[k].status === "conflict")) return "conflict";
  if (required.some(k => stages[k].outcome !== outcomes[k][0])) return "unverified";
  return stages.compile.status;
}

// Proofs of package contents and shipment concern the binary. Attributing them
// to the source additionally requires a continuous compile → retain → package path.
export function assessReceipts({ source, config, configDigest, rows, builds, receipts }) {
  assert.ok(Array.isArray(builds) && Array.isArray(receipts), "invalid evidence lists");
  const measured = new Map(), rejected = [];
  const expected = new Map();
  for (const b of builds) {
    assert.ok(rows.some(row => row.target === b.target) && !expected.has(b.target)
      && text(b.buildUid) && digest(b.objectDigest) && digest(b.artifactDigest)
      && (b.packageDigest === undefined || digest(b.packageDigest)), "invalid or ambiguous build");
    const { repository, revision, file, blob } = source;
    const identity = { repository, revision, file, blob, platform: config.platform, configDigest,
      target: b.target, buildUid: b.buildUid, artifactDigest: b.artifactDigest };
    expected.set(b.target, { identity, objectDigest: b.objectDigest, packageDigest: b.packageDigest ?? null });
  }

  const accepted = new Map(rows.map(({ target }) => [target, []]));
  for (const r of receipts) {
    const { stage, outcome, evidenceDigest, location, subjectDigest } = r;
    const target = r.identity?.target;
    assert.ok(text(target) && text(stage) && Object.hasOwn(outcomes, stage) && outcomes[stage].includes(outcome)
      && digest(evidenceDigest) && text(location) && digest(subjectDigest), "malformed receipt");
    const reject = (code, fields = []) => rejected.push({ target, stage, evidenceDigest, code, fields });
    const build = expected.get(target);
    if (!build) { reject("no_matching_build"); continue; }
    const mismatches = Object.keys(build.identity).filter(k => r.identity[k] !== build.identity[k]);
    const expectedSubject = stage === "compile" || stage === "link" ? build.objectDigest : build.packageDigest;
    if (subjectDigest !== expectedSubject) mismatches.push("subjectDigest");
    if (r.kind !== config.kind) mismatches.push("kind");
    if (mismatches.length) { reject("identity_mismatch", mismatches.sort()); continue; }
    const { selection } = rows.find(row => row.target === target);
    // Partial flags can coexist with measured facts. An unidentified route,
    // incompatible platform or absent generator binding cannot join this proof.
    const blocked = selection.gaps.find(g =>
      ["missing_target", "platform_mismatch", "unsupported_generator"].includes(g.code));
    if (blocked) { reject(blocked.code); continue; }
    accepted.get(target).push({ stage, outcome, subjectDigest, evidenceDigest, location });
  }

  for (const { target, selection } of rows) {
    const proofs = accepted.get(target);
    const stages = Object.fromEntries(Object.keys(outcomes).map(stage =>
      [stage, observation(proofs.filter(p => p.stage === stage), config.kind)]));
    const conflicts = [];
    if (selection.status === "excluded" && (stages.compile.outcome === "compiled" || stages.link.outcome === "retained")) {
      conflicts.push("static_observation_disagreement");
    }
    if (stages.compile.outcome === "not_compiled" && stages.link.outcome === "retained") {
      conflicts.push("retained_without_compilation");
    }
    const contradiction = conflicts.length !== 0;
    const sourceIn = {
      artifact: membership(stages, 2, contradiction),
      package: membership(stages, 3, contradiction),
      shipment: membership(stages, 4, contradiction),
    };
    measured.set(target, { build: expected.get(target) ?? null, stages, sourceIn, conflicts });
  }
  return { measured, rejected: rejected.sort(compare) };
}
