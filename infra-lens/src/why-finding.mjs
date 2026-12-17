import { operationReview } from "./operations.mjs";
import { assessmentView } from "./assessment.mjs";

// Only snapshot data belongs here. Never reconstruct an old rule from the
// current scanner or use the repository path saved in a local history graph.
export function whyFinding(spec, findingId, options = {}) {
  if (typeof findingId !== "string" || !findingId.trim()) {
    throw new Error("Provide a non-empty findingId from infra_findings.");
  }
  const view = assessmentView(spec, options);
  const matches = [...(view.findings || []), ...(view.activeAssessment?.excluded || [])].filter(f => f.id === findingId);
  if (!matches.length) throw new Error("Finding not found in this snapshot. Check the ID with infra_findings.");
  if (matches.length > 1) throw new Error("Ambiguous findingId. This snapshot contains duplicate IDs.");
  const [finding] = matches;
  const ev = finding.evidence;
  const absent = ev?.kind === "absent";
  const present = ev?.kind === "present";
  const evidence = { kind: ev?.kind ?? null, file: ev?.file ?? finding.file ?? null };
  if (ev?.detail) evidence.detail = ev.detail;
  if (absent) evidence.scope = ev.scope ?? null;
  if (present) {
    if (Number.isInteger(ev.line) && ev.line > 0) evidence.line = ev.line;
    if (Number.isInteger(ev.column) && ev.column > 0) evidence.column = ev.column;
  }
  const location = ev?.file && evidence.line
    ? [evidence.file, evidence.line, evidence.column].filter(x => x != null).join(":")
    : evidence.file;
  const meta = spec.scanMeta ?? {};
  const ref = finding.rule;
  const stored = ref && meta.rules?.[ref.id];
  const definition = stored && stored.version === ref.version ? stored : null;
  const rule = ref ? { id: ref.id ?? null, version: ref.version ?? null, threshold: definition?.threshold ?? ref.threshold ?? null } : null;
  const excerpt = present && typeof finding.excerpt === "string" && finding.excerpt.length ? finding.excerpt : null;
  const limitations = [];
  if (definition?.limitation) limitations.push(definition.limitation);
  else if (finding.category === "Native code") limitations.push("Review prompt only. Reachability is unverified.");
  if (absent) limitations.push("Only the searched scope is covered. An anchor is not a matching line.");
  if (!definition) limitations.push("No matching rule definition in this snapshot.");
  if (!meta.commitSha) limitations.push("No verified commit in this snapshot.");
  return {
    findingId, title: finding.title ?? null, category: finding.category ?? null, repo: finding.repo ?? null,
    origin: finding.origin || { kind: "unknown" },
    ...(finding.subject ? { subject: finding.subject } : {}),
    ...(finding.assessment ? { assessment: finding.assessment } : {}),
    ...(finding.operation ? { operation: finding.operation, operationReview: operationReview(finding.operation) } : {}),
    ...(finding.decisions ? { profile: view.activeAssessment.id, decisions: finding.decisions } : {}),
    ...(finding.origin?.refs ? {
      sources: finding.origin.refs.map(ref => {
        const raw = spec.findings.find(f => f.origin?.ref === ref);
        if (!raw) throw Error("Unresolved observation reference " + ref);
        return { ref, id: raw.id, title: raw.title, severity: raw.sev, evidence: raw.evidence, rule: raw.rule,
          rationale: meta.rules?.[raw.rule?.id]?.severityRule || null, ...(raw.excerpt ? { excerpt: raw.excerpt } : {}) };
      }),
    } : {}),
    location, evidence, excerpt,
    ...(excerpt ? { excerptStartLine: finding.excerptStartLine ?? null }
      : { excerptStatus: absent ? "absent evidence has no matching line" : "no excerpt in this snapshot" }),
    ...(present && !excerpt && finding.excerptUnavailable ? { excerptUnavailable: finding.excerptUnavailable } : {}),
    rule,
    severity: { level: finding.sev ?? null, rule: definition?.severityRule ?? null },
    scanMeta: {
      commitSha: meta.commitSha ?? null, scannedAt: meta.scannedAt ?? null, toolVersion: meta.toolVersion ?? null,
      snapshotId: meta.snapshotId ?? null, toolBuild: meta.toolBuild ?? null,
      revisionStatus: meta.revisionStatus ?? null, kind: meta.kind ?? null, config: meta.config ?? null,
    },
    limitations,
  };
}
