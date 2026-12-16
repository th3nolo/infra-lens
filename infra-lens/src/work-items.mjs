// Work routing is independent of priority, title text and issue-tracker vocabulary.
const workRoutes = new Map([
  ["verification", ["operator", "deployment"]],
  ["hardening", ["operator", "deployment"]],
  ["defect", ["maintainer", "upstream"]],
  ["review", ["reviewer", "review"]],
]);
const decisionRoutes = new Map([
  ["verify", "verification"], ["hardening", "hardening"], ["blocker", "verification"], ["defect", "defect"],
]);
const completeWork = new Set(["resolved", "mitigated", "inapplicable", "superseded", "closed"]);
const workText = v => typeof v === "string" && v.trim().length > 0;

export function workErrors(finding) {
  const w = finding.work;
  if (w === undefined) return [];
  const issues = [];
  if (!workRoutes.has(w?.type)) issues.push("type");
  if (!["operator", "maintainer", "reviewer"].includes(w?.owner)) issues.push("owner");
  if (!["deployment", "upstream", "review"].includes(w?.scope)) issues.push("scope");
  if (!workText(w?.component)) issues.push("component");
  if (w?.status != null && w.status !== "open" && !completeWork.has(w.status)) issues.push("status");
  if (w?.environment != null && !workText(w.environment)) issues.push("environment");
  if (w?.adr != null && !workText(w.adr)) issues.push("adr");
  if (!Array.isArray(w?.checks) || !w.checks.length || !w.checks.every(workText)) issues.push("checks");
  return issues.length ? [finding.id + " has invalid or missing work fields · " + issues.join(", ")] : [];
}

export function workOpen(finding) {
  return ![finding.status, finding.work?.status, finding.assessment?.status].some(s => completeWork.has(s));
}

export function workFor(spec, f) {
  const w = f.work;
  const decision = f.assessment;
  const errors = workErrors(f);
  if (errors.length) throw Error(errors[0]);
  const inferred = decisionRoutes.get(decision?.status);
  const workType = w?.type || inferred || "review";
  const [owner, scope] = workRoutes.get(workType);
  const profiles = (spec.activeAssessment?.profiles || []).filter(p =>
    !f.decisions || (Object.hasOwn(f.decisions, p.id) && !completeWork.has(f.decisions[p.id].status)));
  const environments = [...new Set(profiles.map(p => p.environment).filter(workText))];
  const component = w?.component || f.subject?.entry || f.subject?.component || f.nodeIds?.join(", ") || f.repo || "Unspecified";
  const environment = w?.environment || environments.join(", ") || f.environment ||
    ((w?.scope || scope) === "deployment" && spec.defaultEnv !== "detected" && spec.defaultEnv) || "Unspecified";
  const checks = w?.checks || (workText(decision?.check) ? [decision.check] : [
    "Review " + f.id + " against the intended use. Record the applicable requirement, supporting evidence and disposition.",
  ]);
  return {
    workType, owner: w?.owner || owner, scope: w?.scope || scope, component, environment,
    checks, adrRef: w?.adr || null,
    uncertainty: !w && !inferred ? "Work type and responsibility require review." : null,
  };
}

export function workMatches(work, { workType, owner, scope }) {
  return (!workType || work.workType === workType) && (!owner || work.owner === owner) && (!scope || work.scope === scope);
}

export function describeWork(work) {
  return [work.workType, work.owner, work.scope, work.component, work.environment].join(" · ");
}
