import { operationErrors } from "./operations.mjs";
import { workErrors } from "./work-items.mjs";

// This module is also embedded in offline Studio. All decisions are pure
// functions of the saved observations and the operator's explicit plan.
const reviewStates = ["blocker", "defect", "verify", "hardening", "mitigated", "inapplicable", "superseded"];
const reviewLevels = ["critical", "high", "medium", "low"];
const serviceChecks = new Set(["iac", "rate-limiting", "observability-otel", "nginx-security-headers", "nginx-proxy-buffering"]);
const profileFields = ["component", "entry", "artifact", "role", "environment", "exposure", "workload", "availability",
  "recovery", "retention", "servingHosts", "fallback", "stage"];
const meaningful = v => typeof v === "string" && Boolean(v.trim());
const actionable = row => !["mitigated", "inapplicable", "superseded"].includes(row.assessment?.status);
const reference = value => {
  const match = value && typeof value.file === "string" && /^([^:\\]+):([1-9]\d*)(?:-([1-9]\d*))?$/.exec(value.file);
  return Boolean(match && !match[1].split("/").some(part => !part || part === "." || part === "..") &&
    Number.isSafeInteger(Number(match[3] || match[2])) && (!match[3] || Number(match[3]) >= Number(match[2])));
};
const ownList = (o, key) => Array.isArray(o?.[key]) ? o[key] : [];
const reviewScope = profile => [profile.component, profile.entry, profile.artifact].filter(Boolean).join(" · ");

export function validatePlan(spec, plan) {
  const expect = (condition, message) => { if (!condition) throw Error("Assessment: " + message); };
  expect(plan && typeof plan === "object" && !Array.isArray(plan), "provide an object");
  expect(!spec.activeAssessment, "use a full saved snapshot, not a filtered view");
  expect(!plan.snapshotId || plan.snapshotId === spec.scanMeta?.snapshotId, "the plan belongs to a different snapshot");
  expect(Array.isArray(plan.profiles) && plan.profiles.length, "provide at least one named profile");
  expect(plan.reviews == null || Array.isArray(plan.reviews), "reviews must be an array");
  const ids = new Set(), keys = new Set(), references = new Set();
  const files = new Set(spec.project?.coverage?.analyzed);
  const components = new Set([".", ...(spec.project?.repos || []).flatMap(r => [r.name, r.location])]);
  for (const env of Object.values(spec.environments || {})) for (const node of env.nodes || []) {
    components.add(node.id);
    components.add(node.location);
    components.add(node.repo);
  }
  for (const f of spec.findings || []) {
    expect(!ids.has(f.id), "duplicate finding ID " + f.id);
    ids.add(f.id);
    if (f.origin?.ref) {
      expect(!references.has(f.origin.ref), "duplicate observation reference");
      references.add(f.origin.ref);
    }
  }
  expect(![...ids].some(id => id.startsWith("plan/")), "the plan/ prefix is reserved for generated checks");
  for (const p of plan.profiles) {
    expect(p && typeof p.id === "string" && /^[a-z0-9][a-z0-9._-]*$/i.test(p.id) && p.id !== "all" && !keys.has(p.id), "invalid or duplicate profile ID");
    keys.add(p.id);
    if (p.label != null) expect(meaningful(p.label), "invalid label");
    for (const field of profileFields) {
      if (p[field] != null && !["servingHosts", "fallback"].includes(field)) expect(meaningful(p[field]), "invalid " + field);
      if (p.origins?.[field]) expect(["supplied", "inferred", "observed", "proposed", "unknown"].includes(p.origins[field]), "invalid input origin");
      if (p[field] == null && p.origins?.[field]) expect(p.origins[field] === "unknown", "missing value for " + field);
    }
    expect(!p.component || components.has(p.component), "unknown component " + p.component);
    for (const key of ["entry", "artifact"]) expect(!p[key] || !files.size || files.has(p[key]), "unknown " + key + " " + p[key]);
    if (p.entry && p.component) {
      const s = spec.evidence?.controlScopes?.find(c => c.subject.entry === p.entry)?.subject;
      if (s) expect(matchesComponent({ subject: s }, p.component, spec), "entry and component disagree");
    }
    if (p.artifact && spec.evidence?.imageCoverage) {
      expect(spec.evidence.imageCoverage.artifacts.some(a => a.file === p.artifact), "unknown container artifact");
    }
    expect(!p.exposure || ["unknown", "private", "public", "loopback", "internal"].includes(p.exposure), "invalid exposure");
    expect(!p.availability || ["survive-host-loss", "downtime-accepted", "unknown"].includes(p.availability), "invalid availability");
    expect(p.servingHosts == null || (Number.isSafeInteger(p.servingHosts) && p.servingHosts > 0), "invalid servingHosts");
    expect(p.fallback == null || typeof p.fallback === "boolean", "fallback must be true, false or omitted");
    expect(!p.stage || ["planned", "observed", "unknown"].includes(p.stage), "invalid design stage");
    if (p.topologyEvidence) expect(reference(p.topologyEvidence), "topology evidence needs a source location");
    expect(!p.controls || Array.isArray(p.controls), "controls must be an array");
    for (const c of p.controls || []) {
      expect(meaningful(c?.rule) && meaningful(c.component) && components.has(c.component) && reference(c.evidence)
        && meaningful(c.reason), "control needs a rule, component, reason and evidence");
      if (c.entry) expect(files.has(c.entry), "unknown control entry");
      if (c.allEntries != null) expect(typeof c.allEntries === "boolean", "allEntries must be boolean");
      if (c.entry) expect(!c.allEntries, "choose a single entry or allEntries");
    }
  }
  expect(!plan.defaultProfile || plan.defaultProfile === "all" || keys.has(plan.defaultProfile), "unknown default profile");
  for (const review of plan.reviews || []) {
    expect(review && meaningful(review.id) && review.id.trim() === review.id && !ids.has(review.id), "missing or duplicate review ID");
    ids.add(review.id);
    const errors = [...workErrors(review), ...operationErrors(review)];
    expect(!errors.length, errors[0]);
    expect(meaningful(review.title) && meaningful(review.impact) && meaningful(review.fix) && reference(review),
      "review needs a title, impact, fix and source citation");
    expect(reviewLevels.includes(review.sev) && reviewStates.slice(0, 6).includes(review.status), "invalid review severity or status");
    expect(!review.id.startsWith("plan/"), "the plan/ prefix is reserved for generated checks");
    expect(meaningful(review.rationale) && meaningful(review.check) && meaningful(review.condition), "explain the rationale, condition and verification");
    if (["blocker", "defect"].includes(review.status)) {
      expect(meaningful(review.requirement) && meaningful(review.demonstrated) && review.confidence === "high",
        "a blocker or defect needs a requirement, demonstrated failure and high confidence");
      if (review.status === "blocker") expect(review.sev === "critical", "a release blocker has critical priority");
    }
    if (review.sev === "critical") expect(["blocker", "defect"].includes(review.status),
      "reserve critical priority for a demonstrated defect or blocker");
    expect(!review.confidence || ["high", "medium", "low"].includes(review.confidence), "invalid review confidence");
    expect(Array.isArray(review.refs) && review.refs.every(ref => references.has(ref)), "unknown observation reference. Use origin.ref, never a display ID");
    expect(new Set(review.refs).size === review.refs.length, "duplicate observation in review");
    expect(review.replaces == null || typeof review.replaces === "boolean", "replaces must be boolean");
    expect(!review.replaces || review.refs.length, "replacement without an original observation");
    expect(!review.profiles || (Array.isArray(review.profiles) && review.profiles.length && review.profiles.every(id => keys.has(id))), "unknown review profile");
    expect(!review.counterEvidence || (Array.isArray(review.counterEvidence) && review.counterEvidence.every(reference)), "invalid counterevidence");
  }
}

// Additions live alongside the original data. Saving a profile never rewrites
// raw facts, their IDs, the rule snapshot, or the evidence supplied at scan time.
export function withAssessment(spec, plan) {
  validatePlan(spec, plan);
  const retained = new Set(ownList(plan, "reviews").map(review => review.id));
  for (const review of ownList(spec.assessmentPlan, "reviews")) {
    if (!retained.has(review.id)) throw Error("Keep the existing review " + review.id + " or start from the original scan.");
  }
  const result = { ...spec, assessmentPlan: { ...plan, snapshotId: spec.scanMeta?.snapshotId ?? null } };
  // The local history graph may carry an absolute checkout path. Keep it local.
  if (spec.scanMeta?.repoPath != null) {
    const { repoPath, ...portable } = spec.scanMeta;
    result.scanMeta = portable;
  }
  return result;
}

function matchesComponent(f, target, spec) {
  if (!target) return true;
  const s = f.subject;
  if (s?.component != null) {
    if (s.component === target || s.node === target) return true;
    return spec.project?.repos?.some(r => r.location === s.component && r.name === target);
  }
  if (f.rule?.id === "iac") return true;
  if (f.rule?.id === "docker-ci" || s?.artifacts) {
    const directory = spec.project?.repos?.find(r => r.name === target)?.location ??
      Object.values(spec.environments || {}).flatMap(env => env.nodes || []).find(n => n.id === target)?.location ?? target;
    return directory === "." || s?.artifacts?.some(file => file.startsWith(directory + "/"));
  }
  if (f.nodeIds?.includes(target) || f.repo === target) return true;
  const path = f.evidence?.file;
  return path && (target === "." || path.startsWith(target + "/"));
}

function applicable(f, p, spec) {
  if (f.profiles && !f.profiles.includes(p.id)) return false;
  if (f.environments && !f.environments.includes(p.environment)) return false;
  if (p.entry && f.subject?.entry == null && f.category === "Native code") {
    // A runtime entry cannot establish reachability of native dependencies.
    // Keep native prompts available in the original scan and in artifact reviews.
    return p.role === "build" || p.role === "maintainer";
  }
  if (p.entry && f.subject?.entry && f.subject.entry !== p.entry) return false;
  if (p.artifact && f.subject?.artifacts) return f.subject.artifacts.includes(p.artifact);
  return matchesComponent(f, p.component, spec);
}

export function assessObservation(f, p = {}, limitation) {
  const rule = f.rule?.id;
  const decision = {
    status: "verify", confidence: "low", priority: f.sev === "critical" ? "high" : f.sev, potentialImpact: f.impact,
    condition: limitation || "Applicability depends on the selected deployment.",
    mitigation: "No matching mitigating evidence supplied.", check: f.fix,
    rationale: "The source establishes an observation. Its operational effect remains unverified.",
  };
  if (!rule) {
    decision.rationale = "The original report supplies a claim and a citation. Its deployment impact requires independent review.";
    decision.check = "Verify " + f.id + " against the selected configuration and requirement. Record evidence before applying the proposed change.";
    return decision;
  }
  const knownRole = !["inferred", "unknown"].includes(p.origins?.role);
  if (knownRole && serviceChecks.has(rule) && ["library", "cli", "offline"].includes(p.role)) {
    return { ...decision, status: "inapplicable", rationale: "The selected usage has no deployed service. Review the consuming application separately." };
  }
  if (knownRole && ["worker", "batch"].includes(p.role) && ["rate-limiting", "nginx-security-headers", "nginx-proxy-buffering"].includes(rule) && !p.entry) {
    return { ...decision, status: "inapplicable", rationale: "The selected job has no stated request path." };
  }
  const linked = (p.controls || []).find(c => c.rule === rule && c.component === (f.subject?.component ?? p.component) &&
    (c.entry ? c.entry === f.subject?.entry : !f.subject?.entry || c.allEntries === true) &&
    (!c.environment || c.environment === p.environment));
  if (linked) {
    return { ...decision, status: "mitigated", confidence: "medium", mitigation: linked.reason, evidence: linked.evidence,
      rationale: "The operator supplied a matching control for this deployment. Confirm its current operation." };
  }
  if (rule === "docker-ci") {
    const selected = p.artifact ? [p.artifact] : f.subject?.artifacts || [];
    decision.condition = "This image is part of the release or change under review.";
    decision.check = "Identify the owning build and smoke test" + (selected.length ? " for " + selected.join(", ") : "") +
      ". Check the trigger, build context and last successful run.";
  } else if (rule === "iac") {
    decision.condition = "A reproducible deployment is required and the authoritative release configuration is in scope.";
    decision.check = "Locate the release definition, including any separate platform repository, and check that it deploys this component.";
    decision.priority = "medium";
  } else if (rule === "rate-limiting") {
    decision.condition = "Untrusted traffic reaches this entry point without applicable request limits.";
    decision.check = p.exposure === "public" ? f.fix : "Establish who can reach this listener, then verify route and gateway limits.";
    if (!["inferred", "unknown"].includes(p.origins?.exposure) && ["private", "loopback", "internal"].includes(p.exposure)) decision.priority = "medium";
  } else if (rule === "observability-otel") {
    decision.status = "hardening";
    decision.condition = "Tracing is needed to diagnose failures in the selected workload.";
  } else if (rule === "nginx-proxy-buffering") {
    decision.check = "Confirm this route carries streaming traffic and measure delivery before changing buffering.";
  } else if (rule === "nginx-security-headers") {
    decision.check = "Inspect the effective headers on browser responses, including upstream policies.";
  } else if (f.category === "Native code") {
    decision.check = "Confirm this source is shipped and review its use in the selected artifact.";
  }
  return decision;
}

function planChecks(spec, p) {
  const checks = [];
  function add(id, title, status, sev, condition, rationale, check) {
    const evidence = id === "availability" ? p.topologyEvidence : undefined;
    const target = x => [x.component, x.entry, x.artifact].map(v => encodeURIComponent(v || "")).join("|");
    const related = spec.assessmentPlan.profiles.filter(x => id === "entry" ? x.entry :
      id === "availability" ? x.availability === "survive-host-loss" : x.recovery || x.retention);
    const suffix = related.some(x => target(x) !== target(p)) ? "/" + target(p) : "";
    const node = spec.evidence?.controlScopes?.find(c => c.subject.entry === p.entry)?.subject.node;
    checks.push({ id: "plan/" + id + suffix, title, sev, category: "Deployment", repo: p.component || "operator",
      subject: { component: p.component, entry: p.entry, artifact: p.artifact },
      file: evidence?.file || "Operator profile " + p.id, nodeIds: node ? [node] : [], impact: condition, fix: check,
      origin: { kind: "operator", profile: p.id, stage: p.stage || "unknown" },
      assessment: { status, priority: sev, condition, rationale, check, evidence, potentialImpact: condition,
        mitigation: id === "availability" ? (p.fallback ? "A fallback is reported. Validate its independence." : "Independent fallback unconfirmed.") : "No matching runtime evidence supplied.",
        confidence: status === "blocker" ? "high" : "low" } });
  }
  if (p.entry && ["service", "api", "server"].includes(p.role) &&
      !spec.evidence?.controlScopes?.some(s => s.subject.entry === p.entry)) {
    add("entry", "Trace the selected entry point", "verify", "high",
      "The selected executable serves requests through a path the scan could not resolve.",
      "Other listeners cannot establish which controls apply to " + p.entry + ".",
      "Trace startup to the handler and check the active limits, gateway route and telemetry on this path.");
  }
  if (p.availability === "survive-host-loss") {
    const confirmed = p.servingHosts === 1 && p.fallback === false && reference(p.topologyEvidence) &&
      ["planned", "observed"].includes(p.stage) &&
      ["stage", "availability", "servingHosts", "fallback"].every(k => !["unknown", "inferred"].includes(p.origins?.[k]));
    add("availability", confirmed ? "One serving host cannot meet the host-loss requirement" : "Verify host-loss continuity",
      confirmed ? "blocker" : "verify", confirmed ? "critical" : "high",
      "The service must remain available when one host is unavailable.",
      confirmed ? "The " + p.stage + " design specifies one serving host and explicitly rules out a fallback." :
        "The available evidence does not establish independent serving capacity.",
      (confirmed ? "Provide an independent fallback or revise the host-loss requirement. " : "") +
      "Rehearse host loss in an isolated copy of profile " + p.id + (p.environment ? " (" + p.environment + ")" : "") +
      ". Take one host offline in the copy and verify availability, correctness and freshness against the service objective throughout recovery.");
  }
  if (p.recovery || p.retention) {
    add("recovery", "Check recovery against the workload requirements", "verify", "medium",
      [p.recovery, p.retention].filter(Boolean).join(" · "), "Recovery and retention depend on operator requirements.",
      "Restore or rebuild in isolation. Verify data integrity, retained history and elapsed time against the stated requirements.");
  }
  return checks;
}

function forProfile(spec, p) {
  const inScope = (spec.findings || []).filter(f => applicable(f, p, spec));
  const references = new Set(inScope.map(f => f.origin?.ref));
  const reviews = ownList(spec.assessmentPlan, "reviews")
    .filter(r => r.profiles ? r.profiles.includes(p.id) : r.refs.every(ref => references.has(ref)));
  const replaced = new Set(reviews.filter(r => r.replaces).flatMap(r => r.refs));
  const rows = [];
  for (const f of inScope) {
    const assessment = assessObservation(f, p, spec.scanMeta?.rules?.[f.rule?.id]?.limitation);
    if (replaced.has(f.origin?.ref)) {
      assessment.status = "superseded";
      assessment.rationale = "Reviewed in " + reviews.filter(r => r.replaces && r.refs.includes(f.origin.ref)).map(r => r.id).join(", ");
    }
    rows.push({ ...f, assessment });
  }
  for (const r of reviews) {
    rows.push({ ...r, repo: r.repo || "operator", category: r.category || "Review", nodeIds: r.nodeIds || [],
      origin: { kind: r.refs.length ? "enriched" : "manual", refs: r.refs },
      assessment: { status: r.status, confidence: r.confidence || "medium", priority: r.sev, potentialImpact: r.impact,
        condition: r.condition, rationale: r.rationale, mitigation: r.mitigation || "Unspecified", check: r.check,
        evidence: { file: r.file, repo: r.repo, revision: r.revision },
        requirement: r.requirement, demonstrated: r.demonstrated, counterEvidence: r.counterEvidence || [] } });
  }
  return rows.concat(planChecks(spec, p));
}

function describeProfile(p) {
  return { ...p, origins: Object.fromEntries(profileFields.map(field => [field,
    p[field] == null ? "unknown" : p.origins?.[field] || "supplied"])) };
}

export function decisionCounts(rows) {
  const counts = Object.fromEntries(reviewStates.map(key => [key, 0]));
  for (const f of rows) if (Object.hasOwn(counts, f.assessment?.status)) counts[f.assessment.status]++;
  return counts;
}

export function urgentVerifications(rows) {
  return rows.filter(f => f.assessment?.status === "verify" && ["high", "critical"].includes(f.assessment.priority)).length;
}

export function assessmentChecklist(rows) {
  return rows.filter(actionable).map(f => ({
    id: f.id, label: f.assessment?.check || f.fix, priority: f.assessment?.priority || f.sev,
    tag: f.assessment?.status || f.sev, done: false,
  }));
}

// A projection is disposable. Its source is retained outside of the projection
// in Studio, and never serialized into each profile or finding.
export function assessmentView(spec, { profile, env } = {}) {
  if (spec.activeAssessment) return spec;
  const plan = spec.assessmentPlan;
  if (!plan) {
    if (profile && profile !== "all") throw Error("Unknown deployment profile " + profile);
    return spec;
  }
  validatePlan(spec, plan);
  const selected = profile || (env ? "all" : plan.defaultProfile || plan.profiles[0].id);
  const profiles = plan.profiles.filter(p => (selected === "all" || p.id === selected) && (!env || p.environment === env));
  if (!profiles.length) throw Error("No matching deployment profile or environment");
  const unique = new Map();
  for (const p of profiles) {
    for (const f of forProfile(spec, p)) {
      const previous = unique.get(f.id);
      const main = previous && (reviewStates.indexOf(previous.assessment.status) < reviewStates.indexOf(f.assessment.status) ||
        (previous.assessment.status === f.assessment.status && reviewLevels.indexOf(previous.assessment.priority) <= reviewLevels.indexOf(f.assessment.priority))) ? previous : f;
      unique.set(f.id, { ...main, decisions: { ...previous?.decisions, [p.id]: f.assessment } });
    }
  }
  const decisions = [...unique.values()];
  const findings = decisions.filter(actionable);
  const activeAssessment = { id: selected, environment: env, profiles: profiles.map(describeProfile),
    outsideScope: (spec.findings || []).filter(f => !unique.has(f.id)).length,
    counts: decisionCounts(decisions), excluded: decisions.filter(f => !actionable(f)) };
  return { ...spec, findings, checklist: assessmentChecklist(findings), activeAssessment };
}
