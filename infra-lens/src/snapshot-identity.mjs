import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// Stable across JSON key ordering, formatting, display IDs and read times.
// A digest detects a mismatch. Trust still comes from independent source data.
function digest(value) {
  return sha256(JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item));
}

export function sourceRecord(bytes) {
  let lines = bytes.length && bytes.at(-1) !== 10 ? 1 : 0;
  for (let offset = bytes.indexOf(10); offset !== -1; offset = bytes.indexOf(10, offset + 1)) lines++;
  return { lines, sha256: sha256(bytes) };
}

let buildId;
function scannerBuild() {
  if (buildId !== undefined) return buildId;
  try {
    const modules = ["scanner", "scan-inputs", "scan-provenance", "snapshot-identity", "control-evidence",
      "scoped-controls", "ci-coverage", "go-evidence", "go-packages", "native-build", "native-checks", "native-bounds", "source-profile", "assessment"];
    buildId = digest(modules.map(name => [name, sha256(readFileSync(new URL("./" + name + ".mjs", import.meta.url)))]));
  } catch {
    buildId = null;
  }
  return buildId;
}

// A finding reference identifies a source observation, independent of array order.
// An edited file requires an explicit review before an old reference is reused.
export function observationKey(finding, inventory) {
  const e = finding.evidence;
  return "obs-" + digest([finding.rule, finding.subject, e?.kind, e?.file, e?.line, e?.column,
    e?.scope?.pattern, inventory?.[e?.file]?.sha256, ...(e?.trigger ? [e.trigger] : [])]).slice(0, 32);
}

export function snapshotKey(meta, findings, evidence, coverage) {
  const hashes = findings.map(({ id, origin, ...fact }) => digest(fact)).sort();
  return "scan-" + digest([meta.toolBuild, meta.toolVersion, meta.commitSha, meta.revisionStatus, meta.kind,
    meta.inventory, meta.rules, meta.config, evidence, coverage, hashes]);
}

export function identifyScan(meta, inventory, findings, evidence, coverage) {
  meta.inventory = inventory;
  meta.toolBuild = scannerBuild();
  for (const f of findings) {
    f.origin = { kind: "scanner", ref: observationKey(f, inventory) };
  }
  meta.snapshotId = snapshotKey(meta, findings, evidence, coverage);
  return meta;
}
