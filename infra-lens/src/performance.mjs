// Pure functions shared by the CLI, MCP and the offline report. A plan is never a result.
const performanceText = value => typeof value === "string" && value.trim().length > 0;
const performanceObject = value => !!value && typeof value === "object" && !Array.isArray(value);
const comparisons = new Map([
  ["<", (a, b) => a < b], ["<=", (a, b) => a <= b], ["=", (a, b) => a === b],
  [">=", (a, b) => a >= b], [">", (a, b) => a > b],
]);
const runFields = ["metric", "statistic", "denominator", "unit", "environment", "workload", "tier"];

export function evidenceTime(value) {
  if (!performanceText(value) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  const date = value.slice(0, 10);
  const day = new Date(date);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return NaN;
  return Date.parse(value);
}

function metricGaps(record) {
  if (!performanceObject(record)) return ["metric record"];
  const gaps = ["metric", "unit", "environment", "workload"].filter(k => !performanceText(record[k]));
  if (!performanceText(record.statistic) && !performanceText(record.denominator)) gaps.push("statistic or denominator");
  for (const field of ["statistic", "denominator", "tier"]) {
    if (record[field] != null && !performanceText(record[field])) gaps.push(field);
  }
  if (!Number.isFinite(record.value) || (record.unit === "%" && (record.value < 0 || record.value > 100))) gaps.push("value");
  return gaps;
}

function targetGaps(target) {
  const gaps = metricGaps(target);
  if (!comparisons.has(target?.operator)) gaps.push("comparison operator");
  if (target?.minSamples != null && !(Number.isSafeInteger(target.minSamples) && target.minSamples > 0)) gaps.push("minSamples");
  return gaps;
}

function runDecision(target, run, selection) {
  if (run == null) return { status: "planned", reason: "No observation supplied" };
  const gaps = [...targetGaps(target).map(field => "target " + field), ...metricGaps(run)];
  if (!performanceText(run.evidence)) gaps.push("evidence");
  if (!(evidenceTime(run.end) > evidenceTime(run.start))) gaps.push("ordered time window with offsets");
  if (!Number.isSafeInteger(run.samples) || run.samples < (target?.minSamples || 1)) gaps.push("sample count");
  if ((target?.tier || selection.tier) && !performanceText(run.tier)) gaps.push("tier");
  if (gaps.length) return { status: "incomplete", reason: "Missing or invalid " + gaps.join(", ") };
  const mismatches = runFields.filter(k => (k !== "tier" || target.tier != null) && target[k] !== run[k]);
  for (const field of ["tier", "environment"]) {
    if (selection[field] && run[field] !== selection[field]) mismatches.push("selected " + field + " " + selection[field]);
  }
  if (mismatches.length) return { status: "mismatch", reason: "Different " + mismatches.join(", ") };
  const pass = comparisons.get(target.operator)(run.value, target.value);
  return { status: pass ? "pass" : "fail", reason: pass ? "Target met in this run" : "Target missed in this run" };
}

function describeMetric(row, operator = "") {
  if (!performanceObject(row)) return performanceText(row) ? row : "";
  return [row.metric, row.statistic, row.denominator && "per " + row.denominator, operator,
    Number.isFinite(row.value) ? String(row.value) : "?", row.unit, row.environment, row.workload, row.tier]
    .filter(performanceText).join(" ");
}

export function capacityTestResult(plan, selection = {}) {
  const { target, threshold, goal, tool, run } = plan;
  const decision = runDecision(target, run, selection);
  const targetText = [describeMetric(target, target?.operator), threshold,
    target?.minSamples && "minimum samples " + target.minSamples].filter(performanceText).join(" · ");
  const measured = run == null ? "" : ["Observed", describeMetric(run), run.start, run.end,
    Number.isSafeInteger(run.samples) && run.samples + " samples", run.evidence].filter(performanceText).join(" · ");
  const summary = [goal, tool, targetText && "Target · " + targetText, measured, decision.reason].filter(performanceText).join(" · ");
  return { ...plan, ...decision, summary };
}

function preciseEnough(value, resolution) {
  if (!Number.isFinite(resolution) || resolution <= 0 || !Number.isFinite(value)) return false;
  const steps = value / resolution;
  return Number.isSafeInteger(Math.round(steps)) && Math.abs(steps - Math.round(steps)) <= 1e-8;
}

export function modelEstimate(item) {
  const gaps = ["id", "metric", "unit", "workload", "conditions"].filter(k => !performanceText(item[k]));
  if (!["assumption", "model"].includes(item.kind)) gaps.push("assumption or model");
  if (!performanceText(item.source) && !performanceText(item.derivation)) gaps.push("source or derivation");

  const bounded = item.configured != null || item.cap != null;
  const effective = bounded ? Math.min(item.configured, item.cap) : item.value;
  const amounts = bounded ? [item.configured, item.cap] : [item.value];
  if (!amounts.every(n => Number.isFinite(n) && n >= 0)) gaps.push("non-negative inputs in one unit");
  if (bounded && (item.value != null || item.effective != null && item.effective !== effective)) {
    gaps.push("effective bound must equal min(configured, cap)");
  }
  if (!bounded && item.effective != null && item.effective !== item.value) gaps.push("inconsistent value");
  if (!amounts.every(n => preciseEnough(n, item.resolution ?? 1))) gaps.push("unsupported precision for the stated resolution");
  const known = !gaps.length;
  const summary = [item.kind, item.metric, known && (bounded
    ? "configured " + item.configured + ", cap " + item.cap + ", effective " + effective + " " + item.unit + " (minimum of both)"
    : effective + " " + item.unit), item.workload, item.conditions, item.source, item.derivation,
    !known && "Unverified · " + gaps.join(", ")].filter(performanceText).join(" · ");
  return { ...item, effective: known ? effective : null, gaps, summary };
}

export function performanceErrors(spec) {
  const errors = [];
  const scaling = spec.scaling || {};
  const cm = spec.capacityModel || spec.pgSimulatorDefaults;
  for (const plan of Array.isArray(scaling.capacityTests) ? scaling.capacityTests : []) {
    if (!performanceObject(plan)) continue;
    if (performanceObject(plan.target)) {
      const gaps = targetGaps(plan.target);
      if (gaps.length) errors.push(plan.id + " has an invalid target · " + gaps.join(", "));
      if (plan.target.tier && Array.isArray(cm?.tiers) && !cm.tiers.some(t => t?.id === plan.target.tier)) {
        errors.push(plan.id + " has an unknown target tier.");
      }
    }
    if (plan.run != null && !performanceObject(plan.run)) errors.push(plan.id + " needs an observation object.");
    if (plan.status != null) errors.push(plan.id + " status is derived. Supply a target and run instead.");
  }
  for (const item of Array.isArray(scaling.estimates) ? scaling.estimates : []) {
    if (!performanceObject(item)) continue;
    const { gaps } = modelEstimate(item);
    if (gaps.length) errors.push("Invalid estimate " + item.id + " · " + gaps.join(", "));
  }
  return errors;
}
