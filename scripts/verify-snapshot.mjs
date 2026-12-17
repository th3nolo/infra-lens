#!/usr/bin/env node
// Validate the portable artifact only. Never open a path supplied by its contents.
import { readFileSync } from "node:fs";
import { posix, win32 } from "node:path";
import { validateEvidence } from "../infra-lens/src/evidence-integrity.mjs";

function check(ok, message) {
  if (!ok) throw Error(message);
}
const present = value => typeof value === "string" && value.trim().length > 0;
const fileFields = new Set([
  "file", "files", "filename", "repoPath", "root", "stateDir", "cwd", "location", "dir", "moduleDir", "fromDir", "toDir",
  "manifest", "entry", "source", "buildFiles", "analyzed", "artifact", "artifacts", "workflow", "definitions",
]);

function relativeFile(value) {
  return present(value) && !posix.isAbsolute(value) && !win32.isAbsolute(value) &&
    !/^(?:file:|[a-z]:)/i.test(value) && !value.split(/[\\/]/).includes("..");
}

function checkPaths(item, field) {
  if (!item || typeof item !== "object") return;
  for (const [key, value] of Object.entries(item)) {
    const name = Array.isArray(item) ? field : key;
    // A registered HTTP route is a URL path, not a filesystem citation.
    const pathField = fileFields.has(name) || (name === "path" && !item.method && !item.proxy);
    if (pathField && typeof value === "string") check(relativeFile(value), "Expected repository-relative paths in " + name);
    if (name === "inventory") {
      for (const path of Object.keys(value || {})) check(relativeFile(path), "Invalid inventory path");
    }
    checkPaths(value, name);
  }
}

function verify(spec, evidenceOnly) {
  const meta = spec?.scanMeta;
  check(spec?.readOnly === true, "Missing readOnly marker");
  check(present(meta?.toolVersion) && present(meta.scannedAt) && Number.isFinite(Date.parse(meta.scannedAt)),
    "Missing scanMeta tool version or scan time");
  check((meta.revisionStatus === "analyzed-files-match" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(meta.commitSha)) ||
    (meta.commitSha === null && ["unavailable", "unverified-changes"].includes(meta.revisionStatus)),
    "Missing or invalid scanMeta.commitSha");
  const config = meta.config;
  const coverage = spec.project?.coverage;
  check(meta.kind && meta.kind === spec.project?.kind && meta.rules && meta.inventory && meta.snapshotId &&
    config?.limits && typeof config.includeExcerpts === "boolean" &&
    Array.isArray(config.appliedRules?.applied) && Array.isArray(config.appliedRules?.skipped) &&
    Array.isArray(coverage?.analyzed) && Array.isArray(coverage.skipped) &&
    coverage.total === coverage.analyzed.length + coverage.skipped.length &&
    config.coverage?.total === coverage.total && config.coverage.analyzed === coverage.analyzed.length &&
    config.coverage.skipped === coverage.skipped.length, "Missing or inconsistent scan metadata and coverage");
  checkPaths(spec, "");
  // A control signal records only a recognized API token or dependency
  // name. Verbatim source lines belong to findings and edge citations.
  if (evidenceOnly) check(config.includeExcerpts === false, "Use a scan without --include-excerpts in evidence-only mode");
  check(Array.isArray(spec.findings), "Missing findings");
  for (const f of [...spec.findings, ...(spec.vendored?.findings || [])]) {
    if (evidenceOnly) check(f.excerpt == null, "Evidence-only findings must omit source excerpts");
    const ev = f.evidence, rule = meta.rules[f.rule?.id];
    check(rule && rule.version === f.rule.version && present(rule.threshold) && present(rule.severityRule),
      "Missing rule definition for " + f.id);
    if (ev?.kind === "absent") {
      check(ev.scope?.pattern && !f.excerpt, "Missing search scope or unexpected excerpt for " + f.id);
    } else {
      check(ev?.kind === "present" && f.file === ev.file + ":" + ev.line &&
        Number.isSafeInteger(ev.line) && ev.line > 0 && meta.inventory[ev.file]?.lines >= ev.line,
        "Missing source citation for " + f.id);
      if (!evidenceOnly) {
        check(present(f.excerpt) && Number.isSafeInteger(f.excerptStartLine) && f.excerptStartLine > 0 &&
          f.excerptStartLine <= ev.line && f.excerptStartLine + f.excerpt.split("\n").length > ev.line,
          "Missing excerpt for " + f.id + ". Scan with --include-excerpts or check an unquoted scan with --evidence-only.");
      }
    }
  }
  check(spec.environments?.[spec.defaultEnv], "Missing default environment");
  for (const graph of [...Object.values(spec.environments), ...Object.values(spec.views || {})]) {
    const ids = new Set((graph.nodes || []).map(n => n.id));
    check(Array.isArray(graph.edges), "Missing topology edges");
    for (const edge of graph.edges) {
      const e = edge.evidence;
      if (evidenceOnly) check(e?.excerpt == null, "Evidence-only edges must omit source excerpts");
      const cited = e && Number.isSafeInteger(e.line) && e.line > 0 && meta.inventory[e.file]?.lines >= e.line &&
        (!edge.file || edge.file === e.file + ":" + e.line);
      check(ids.has(edge.from) && ids.has(edge.to) &&
        (edge.inferred === true ? !e && present(edge.reason) : cited),
        "Missing or inconsistent edge provenance for " + edge.from + " -> " + edge.to);
    }
  }
  const { errors } = validateEvidence(spec);
  check(!errors.length, errors[0]);
  return meta.commitSha || "revision " + meta.revisionStatus;
}

try {
  const args = process.argv.slice(2);
  const files = args.filter(a => a !== "--evidence-only");
  check(files.length === 1, "Usage: node scripts/verify-snapshot.mjs snapshot.json [--evidence-only]");
  const revision = verify(JSON.parse(readFileSync(files[0], "utf8")), args.includes("--evidence-only"));
  console.log("Snapshot structure and recorded evidence passed · " + revision);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
