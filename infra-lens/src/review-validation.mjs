import { operationErrors } from "./operations.mjs";
import { workErrors } from "./work-items.mjs";
import { performanceErrors } from "./performance.mjs";
import { reviewSections } from "./review-scope.mjs";

const text = value => typeof value === "string" && !!value.trim();
const record = value => value != null && typeof value === "object" && !Array.isArray(value);

export function reviewErrors(spec) {
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  const scope = spec.reviewScope;
  const states = reviewSections(spec);
  if (scope != null) {
    check(record(scope) && text(scope.role) && record(scope.sections) && Object.keys(scope.sections).length,
      "reviewScope requires an intended role and section decisions.");
    for (const [key, item] of Object.entries(scope.sections || {})) {
      check(states.some(s => s.key === key), "Unknown review section " + key);
      check(record(item) && ["assessed", "inapplicable", "unknown"].includes(item.status), "Invalid section status for " + key);
    }
    for (const { key, supplied, status } of states) {
      const item = scope.sections?.[key];
      if (status === "assessed") {
        check(supplied && text(item.evidence), key + " needs content and supporting evidence.");
      } else if (item) {
        check(text(item.reason) && !supplied, key + " needs an omission reason and cannot contain a conflicting result.");
      } else if (supplied && !spec.project?.coverage && !spec[key]?.notApplicable) {
        errors.push("Declare the assessment and evidence for " + key + ".");
      }
    }
    if (scope.compareProviders != null) check(typeof scope.compareProviders === "boolean", "compareProviders must be a boolean.");
  }

  function list(parent, key, path, valid, identity) {
    if (parent?.[key] === undefined) return;
    const label = path ? path + "." + key : key;
    const rows = parent[key];
    if (!Array.isArray(rows)) return errors.push(label + " must be an array.");
    const seen = new Set();
    for (const [i, row] of rows.entries()) {
      check(valid(row), label + "[" + i + "] is malformed or missing evidence.");
      if (identity) {
        const id = row?.[identity];
        check(text(id) && !seen.has(id), label + " needs distinct " + identity + " values.");
        seen.add(id);
      }
    }
  }

  for (const key of ["capacityModel", "pgSimulatorDefaults", "costModel", "scaling", "multicloud",
    "iamAndNetwork", "compliance", "selfHosted"]) {
    const section = spec[key];
    if (section === undefined) continue;
    check(record(section) && Object.keys(section).length, key + " must be a populated object.");
    if (section?.notApplicable != null) check(["compliance", "selfHosted"].includes(key) &&
      text(section.notApplicable) && Object.keys(section).length === 1,
      key + ".notApplicable requires a reason and no conflicting assertions.");
  }

  const expected = {
    scaling: ["statelessMatrix", "stages", "capacityTests", "estimates"],
    multicloud: ["providers", "scaleToZeroVerdict"],
    iamAndNetwork: ["ilbVerdict", "serviceAccounts", "separationPrinciples"],
    compliance: ["notApplicable", "gdprScorecard", "reprocessingRisks", "customerReadiness", "contractualChecklist"],
    selfHosted: ["notApplicable", "ingressOptions", "graduationTriggers", "addOnServices", "bareMetalChecklist", "operations"],
  };
  for (const [key, fields] of Object.entries(expected)) {
    if (spec[key] != null) check(fields.some(f => spec[key][f] != null), key + " has no recognized assessment data. Supply " + fields.map(f => key + "." + f).join(" or ") + ".");
  }

  const cm = spec.capacityModel || spec.pgSimulatorDefaults;
  if (cm) {
    check(!spec.capacityModel || !spec.pgSimulatorDefaults, "Choose a single capacity model.");
    if (cm.kind != null) check(["connection-pool", "serverless-concurrency", "k8s-replicas", "custom"].includes(cm.kind),
      "Unknown capacityModel.kind.");
    if (cm.rollingMultiplier != null) check(Number.isFinite(cm.rollingMultiplier) && cm.rollingMultiplier >= 1,
      "rollingMultiplier must be at least 1.");
    check(Array.isArray(cm.tiers) && cm.tiers.length > 0, "The capacity model needs a tier with a known limit.");
    list(cm, "tiers", "capacityModel", t => record(t) && Number.isFinite(t.maxCapacity ?? t.maxConnections) &&
      (t.maxCapacity ?? t.maxConnections) > 0 && (t.computeUsd == null || Number.isFinite(t.computeUsd) && t.computeUsd >= 0), "id");
    for (const key of ["current", "recommended"]) {
      if (cm[key] !== undefined) check(record(cm[key]), "Invalid capacity profile " + key);
      for (const [name, n] of Object.entries(cm[key] || {})) {
        if (name === "tier") check(text(n), "Invalid " + key + ".tier");
        else if (typeof n === "number" || ["rps", "avgDurationMs", "burstFactor", "queueWorkers", "serviceCount",
          "replicasPerService", "cpuPerPod", "surgePct", "demand", "burstMultiplier", "maxInstances", "workerInstances",
          "apiPool", "workerPool", "jobPool", "listenConnectionsPerApi"].includes(name)) {
          check(Number.isFinite(n) && n >= 0, "Invalid " + key + "." + name);
        }
      }
    }
    for (const tier of Array.isArray(cm.tiers) ? cm.tiers : []) {
      const reserve = cm.adminReserve ?? (cm.kind === "connection-pool" || spec.pgSimulatorDefaults ? 5 : 0);
      check(Number.isFinite(reserve) && reserve >= 0 && reserve < (tier?.maxCapacity ?? tier?.maxConnections), "adminReserve must be below the tier limit.");
    }
  }
  const sc = spec.scaling;
  list(sc, "statelessMatrix", "scaling", r => text(r?.component) &&
    (["stateless", "nearly-stateless", "stateful"].includes(r.statefulness) ||
      /^(Stateless|Nearly Stateless|Mostly Stateless|Semi-Stateless|Casi Stateless|Stateful)/i.test(r.classification || "")));
  list(sc, "stages", "scaling", r => text(r?.changes), "stage");
  list(sc, "capacityTests", "scaling", r => text(r?.name) &&
    (r.goal == null || text(r.goal)) && (r.tool == null || text(r.tool)) &&
    ((r.target == null || text(r.target)) && text(r.threshold) || record(r.target) && r.threshold == null), "id");
  list(sc, "estimates", "scaling", record, "id");
  errors.push(...performanceErrors(spec));
  const mc = spec.multicloud;
  list(mc, "providers", "multicloud", p => text(p?.name) && (text(p?.compute) || text(p?.verdict)), "id");
  if (mc?.scaleToZeroVerdict !== undefined) check(text(mc.scaleToZeroVerdict?.headline), "Missing scale-to-zero rationale.");
  for (const field of ["canScaleToZero", "cannotScaleToZero"]) list(mc?.scaleToZeroVerdict, field, "multicloud.scaleToZeroVerdict", text);
  if (scope?.compareProviders === true) check(Array.isArray(mc?.providers) && mc.providers.length >= 2,
    "The requested comparison requires two distinct providers.");
  const iam = spec.iamAndNetwork;
  if (iam?.ilbVerdict !== undefined) check(typeof iam.ilbVerdict?.neededNow === "boolean" && text(iam.ilbVerdict?.summary),
    "A load-balancer decision needs neededNow and a rationale.");
  list(iam, "serviceAccounts", "iamAndNetwork", a => text(a?.workload) && text(a?.mustNotHave), "name");
  if (Array.isArray(iam?.serviceAccounts)) {
    for (const row of iam.serviceAccounts) {
      for (const field of ["roles", "secrets"]) list(row, field, "iamAndNetwork.serviceAccounts", text);
    }
  }
  for (const field of ["whenNeeded", "reasons"]) list(iam?.ilbVerdict, field, "iamAndNetwork.ilbVerdict", text);
  list(iam, "separationPrinciples", "iamAndNetwork", text);
  list(spec.compliance, "gdprScorecard", "compliance", g => text(g?.area) && text(g?.codeEvidence) && text(g?.status));
  list(spec.compliance, "reprocessingRisks", "compliance", text);
  list(spec.compliance, "customerReadiness", "compliance", r => text(r?.segment) && text(r?.detail) && text(r?.status));
  list(spec.compliance, "contractualChecklist", "compliance", r => text(r?.item) && text(r?.why));
  list(spec.selfHosted, "operations", "selfHosted", record, "id");
  if (Array.isArray(spec.selfHosted?.operations)) {
    for (const operation of spec.selfHosted.operations) {
      if (record(operation)) errors.push(...operationErrors({ id: operation.id, operation }));
    }
  }
  list(spec.selfHosted, "ingressOptions", "selfHosted", r => text(r?.name));
  list(spec.selfHosted, "graduationTriggers", "selfHosted", r => text(r?.phase) && text(r?.when) && text(r?.action));
  list(spec.selfHosted, "addOnServices", "selfHosted", r => text(r?.tool) && text(r?.why));
  list(spec.selfHosted, "bareMetalChecklist", "selfHosted", text);
  if (Array.isArray(spec.findings)) {
    for (const f of spec.findings) if (record(f)) errors.push(...workErrors(f), ...operationErrors(f));
  }
  list(spec, "checklist", "", r => text(r?.label), "id");
  list(spec, "markdownSections", "", r => text(r?.title) && text(r?.md));
  list(spec, "decisionRationale", "", r => text(r?.decision) && Array.isArray(r.why) && r.why.some(text));
  return errors;
}
