// Shared with the offline report. Topology does not confer an agreement.
const priceNumber = n => typeof n === "number" && Number.isFinite(n) && n >= 0;
const priceText = s => typeof s === "string" && Boolean(s.trim());
const coverageTiers = ["unknown", "none", "zonal", "regional"];

export function availabilityFor(tier = {}) {
  const agreement = tier.agreement;
  const legacy = String(tier.sla || "").trim();
  const absent = tier.hasSla === false || /^(?:no\s*sla|sin\s*sla|best[ -]?effort)\b/i.test(legacy);
  const explicit = [tier.slaTier, agreement?.tier].filter(v => v != null && v !== "unknown");
  const denied = absent || explicit.includes("none");
  const conflict = new Set(explicit).size > 1 || (denied &&
    (tier.hasSla === true || explicit.some(v => v === "zonal" || v === "regional")));
  const declared = explicit[0] || (tier.slaTier == null && !agreement && /^(zonal|regional) SLA$/i.exec(legacy)?.[1].toLowerCase());
  const scoped = !agreement || (priceText(agreement.source) && priceText(agreement.component));
  const level = denied ? "none" : scoped && !conflict && coverageTiers.includes(declared) ? declared : "unknown";
  return {
    ha: typeof tier.ha === "boolean" ? tier.ha : null,
    provider: { tier: level, component: agreement?.component || tier.label || tier.id || null, source: agreement?.source || null },
    objective: tier.serviceObjective ?? null,
    measured: tier.measuredAvailability ?? null,
    conflict,
  };
}

export function availabilityText(a) {
  const { tier, component, source } = a.provider;
  const terms = { none: "No SLA", unknown: "SLA unknown", zonal: "Zonal SLA", regional: "Regional SLA" }[tier];
  return [
    (component || "Unspecified component") + " · " + terms,
    source || (["regional", "zonal"].includes(tier) ? "declared, source unavailable" : ""),
    a.conflict && "conflicting terms",
    a.ha === true ? "HA configured" : a.ha === false ? "HA off" : "",
    a.objective && "Service objective " + a.objective,
    a.measured && "Measured " + a.measured.value + " · " + a.measured.window + " · " + a.measured.source,
  ].filter(Boolean).join(" · ");
}

export function costHeadline(result) {
  if (result.status === "NOT_ASSESSED") return "Not assessed";
  const amount = result.status === "INCOMPLETE" ? "Incomplete estimate" : "Estimated USD " + result.totalMonthlyUsd + "/month";
  return result.scenarioLabel + (result.adjusted ? " (adjusted)" : "") + " · " + amount;
}

function chooseTier(cm, selected, params) {
  const byId = id => cm.tiers.find(t => t.id === id);
  if (selected && !byId(selected)) throw Error("Unknown tier " + selected);
  if (params.sla == null) return byId(selected) || cm.tiers[0];
  if (typeof params.sla !== "boolean") throw Error("sla must be true or false");
  const accepts = t => !t.availability.conflict && t.hasSla === params.sla;
  const preferred = byId(selected);
  if (preferred && accepts(preferred)) return preferred;
  const match = !params.tier && cm.tiers.find(accepts);
  if (!match) throw Error("No matching tier with explicit " + (params.sla ? "SLA coverage" : "absence of an SLA"));
  return match;
}

function formulaInputs(m, args) {
  const entries = (m.dimensions || []).map(d => {
    const value = Object.hasOwn(args, d.id) ? args[d.id] : d.default;
    return [d.id, value ?? null];
  });
  return Object.fromEntries(entries);
}

function managedInputs(m, rec, p) {
  const [count, cpu] = String(p.wSel || "").split(":").map(Number);
  const legacyWorker = String(p.wSel || "").includes(":");
  const values = {
    apiInstances: p.apiInstances ?? p.inst ?? p.maxInstances ?? rec.maxInstances ?? 1,
    apiCpu: p.apiCpu ?? 1,
    workerInstances: p.workerInstances ?? (legacyWorker ? count : rec.workerInstances ?? 1),
    workerVcpu: p.workerVcpu ?? (legacyWorker ? cpu : 1),
    activeHours: p.activeHours ?? p.sseHours ?? p.sse ?? 220,
    concurrentStreams: p.concurrentStreams ?? p.streams ?? 0,
    storageGb: p.storageGb ?? p.ssd ?? m.defaultStorageGb ?? 20,
    unitCount: p.unitCount ?? p.orgs ?? 15,
    queueMode: p.queueMode ?? p.valkey ?? (m.hasQueue === false ? "none" : "base"),
    stagingMode: p.stagingMode ?? p.stg ?? (p.staging ? "on" : "off"),
    cdnFrontend: p.cdnFrontend ?? p.gcsFrontend ?? p.gcs ?? true,
    wafEnabled: p.wafEnabled ?? p.armor ?? false,
    observabilityEnabled: p.observabilityEnabled ?? p.obs ?? true,
  };
  // A missing optional field can use the model default. An explicit null records an unknown.
  for (const key of Object.keys(values)) if (p[key] === null) values[key] = null;
  return values;
}

function managedGaps(p) {
  const gaps = [];
  for (const field of ["apiInstances", "workerInstances", "concurrentStreams"]) {
    if (!Number.isSafeInteger(p[field]) || p[field] < 0) gaps.push(field);
  }
  for (const field of ["storageGb", "unitCount", "activeHours"]) {
    if (!priceNumber(p[field])) gaps.push(field);
  }
  for (const field of ["cdnFrontend", "wafEnabled", "observabilityEnabled"]) {
    if (typeof p[field] !== "boolean") gaps.push(field);
  }
  if (p.apiInstances === 0 && p.concurrentStreams > 0) gaps.push("Streams require an API instance");
  if (!["none", "base", "pico", "ha"].includes(p.queueMode)) gaps.push("queueMode");
  if (!["off", "zero", "on"].includes(p.stagingMode)) gaps.push("stagingMode");
  return gaps;
}

// Retain unpriced items. A known subtotal is never a complete estimate.
function costLine(id, component, terms, detail = "", color = "var(--chart-1)") {
  const missing = terms.filter(t => !priceNumber(t.quantity) || !priceNumber(t.unitPriceUsd) ||
    !Number.isFinite(t.quantity * t.unitPriceUsd)).map(t => t.label);
  const amount = terms.reduce((sum, t) => sum + t.quantity * t.unitPriceUsd, 0);
  if ((!terms.length || !Number.isFinite(amount)) && !missing.length) missing.push(id);
  return { id, component, detail, terms, missing, color, monthlyUsd: missing.length ? null : Math.round(amount) };
}

function term(label, quantity, unitPriceUsd) {
  return { label, quantity: priceNumber(quantity) ? quantity : null, unitPriceUsd: priceNumber(unitPriceUsd) ? unitPriceUsd : null };
}

function formulaLines(m, values, tier) {
  const lines = [];
  for (const item of m.lineItems || []) {
    const terms = [];
    const cond = item.when;
    if (cond) {
      const v = values[cond.dimension];
      if (v == null) terms.push(term(cond.dimension, null, null));
      else if ((cond.equals !== undefined && cond.equals !== v) || (cond.notEquals !== undefined && cond.notEquals === v) ||
        (cond.truthy && !v)) {
        if (m.showZeroLineItems) lines.push(costLine(item.id, item.label || item.id, [term("Inactive", 0, 0)]));
        continue;
      }
    }
    if (Object.hasOwn(item, "baseUsd")) terms.push(term("Base", 1, item.baseUsd));
    if (item.useTierCompute) terms.push(term("Tier compute", 1, tier?.computeUsd));
    if (item.cases) {
      const key = values[item.dimension];
      terms.push(term(item.dimension + " · " + key, 1,
        key != null && Object.hasOwn(item.cases, key) ? item.cases[key] : null));
    }
    for (const row of item.terms || []) {
      const units = values[row.dimension];
      const free = row.freeUnits ?? 0;
      const mult = row.multiplyByDimension ? values[row.multiplyByDimension] : 1;
      const qty = [units, free, mult].every(priceNumber) ? Math.max(0, units - free) * mult : null;
      const label = row.dimension + (free ? " after " + free + " free" : "") +
        (row.multiplyByDimension ? " × " + row.multiplyByDimension : "");
      terms.push(term(label, qty, row.ratePerUnitUsd));
    }
    const component = (item.label || item.id).replace(/\{(\w+)\}/g,
      (_, key) => key === "tier" ? tier?.label || "" : String(values[key] ?? "?"));
    const line = costLine(item.id, component, terms, item.detail, item.color);
    if (line.monthlyUsd !== 0 || m.showZeroLineItems) lines.push(line);
  }
  return lines;
}

function managedCost(m, p, tier, t) {
  const L = m.labels || {};
  const threshold = m.activeBillingThresholdHours ?? m.sseInstanceBillingThresholdHours ?? 0;
  const fixed = p.activeHours >= threshold;
  const cpuFactor = p.apiCpu === 1 ? 1 : p.apiCpu === 2 ? m.apiDoubleCpuMultiplier : null;
  const rate = fixed ? m.apiInstanceBillingMonthlyUsd : [m.apiIdleMonthlyUsd, m.apiActiveSlopeUsd, p.activeHours].every(priceNumber)
    ? m.apiIdleMonthlyUsd + p.activeHours / 730 * m.apiActiveSlopeUsd : null;
  const apiRate = priceNumber(rate) && priceNumber(cpuFactor) ? Math.round(rate * cpuFactor) : null;
  const workerRate = p.workerVcpu === 1 ? m.workerOneCpuMonthlyUsd : p.workerVcpu === 0.5 ? m.workerHalfCpuMonthlyUsd : null;
  const compute = tier?.computeUsd !== undefined ? tier.computeUsd :
    tier?.hasSla === true ? m.sqlSlaMonthlyUsd : tier?.hasSla === false ? m.sqlNoSlaMonthlyUsd : null;
  const db = [term("Compute", 1, compute)];
  if (p.storageGb !== 0) {
    db.push(term("Storage GB", p.storageGb, tier?.ha ? m.storageHaGbRateUsd : m.storageGbRateUsd));
    db.push(term("Backup GB", p.storageGb, m.backupGbRateUsd));
  }
  const lines = [];
  function add(id, component, terms, detail) {
    lines.push(costLine(id, component, terms, detail, "var(--chart-" + (lines.length % 6 + 1) + ")"));
  }
  add("db", L.dbName || t.defaultDbName, db, tier?.label || "Unknown tier");
  if (p.apiInstances !== 0) add("api", L.apiName || t.defaultApiName, [term("Instances", p.apiInstances, apiRate)],
    p.apiCpu + " vCPU · " + (fixed ? t.billingInstance : p.activeHours + " active hours / 730 · " + t.billingRequest));
  if (p.workerInstances !== 0) add("worker", L.workerName || t.defaultWorkerName,
    [term("Instances", p.workerInstances, workerRate)], p.workerVcpu + " vCPU");
  if (p.queueMode !== "none") {
    const ha = p.queueMode === "ha";
    const rate = ha ? m.queueHaMonthlyUsd ?? m.valkeyHaMonthlyUsd :
      ["base", "pico"].includes(p.queueMode) ? m.queueMonthlyUsd ?? m.valkeyMonthlyUsd : null;
    add("queue", ha ? L.queueHaName || t.defaultQueueHaName : L.queueBaseName || t.defaultQueueBaseName,
      [term(p.queueMode || "Unknown queue", 1, rate)]);
  }
  const edge = [term("Edge", 1, m.edgeMonthlyUsd ?? m.albMonthlyUsd)];
  if (p.wafEnabled) edge.push(term(L.wafLabel || t.defaultWafName, 1, m.wafMonthlyUsd));
  add("edge", L.edgeName || t.defaultEdgeName, edge);
  add("frontend", p.cdnFrontend ? L.frontendCdnName || t.defaultFrontendCdnName : L.frontendContainerName || t.defaultFrontendContainerName,
    [term(p.cdnFrontend ? "CDN" : "Container", 1, p.cdnFrontend ? m.frontendCdnMonthlyUsd ?? m.frontendGcsCdnMonthlyUsd :
      m.frontendContainerMonthlyUsd ?? m.frontendCloudRunMonthlyUsd)]);
  if (p.observabilityEnabled) add("obs", L.obsName || t.defaultObsName,
    [term("Base", 1, m.obsBaseMonthlyUsd), term("Units", p.unitCount, m.obsPerUnitMonthlyUsd)]);
  add("security", L.securityName || t.defaultSecurityName, [term("Base", 1, m.securityMonthlyUsd ?? m.kmsSecretsRegistryMonthlyUsd)]);
  if (p.stagingMode !== "off") add("staging", L.stagingLabel || t.defaultStagingName,
    [term(p.stagingMode, 1, p.stagingMode === "on" ? m.stagingEnvMonthlyUsd : p.stagingMode === "zero" ? m.stagingZeroMonthlyUsd : null)]);
  const streams = p.apiInstances > 0 && priceNumber(p.concurrentStreams) ? Math.ceil(p.concurrentStreams / p.apiInstances) : null;
  return {
    ...p, lineItems: lines, billingModeApi: fixed ? "instance-based" : "request-based",
    activeHoursPerMonth: p.activeHours, sseHoursPerMonth: p.activeHours,
    activeBillingThresholdHours: threshold, sseBillingThresholdHours: threshold,
    streamsPerInst: streams,
    recommendedConcurrency: streams == null ? null : Math.max(m.concurrencyBase ?? 80, Math.ceil((streams + 40) / 20) * 20),
  };
}

export function priceScenario(spec, params, cm, t) {
  const m = spec.costModel;
  if (!m) return { status: "NOT_ASSESSED", reason: "No cost model was supplied." };
  const scenarios = m.scenarios || [];
  const preset = params.scenario ? scenarios.find(s => s.id === params.scenario) : scenarios[0];
  if (params.scenario && !preset) throw Error("Unknown cost scenario " + params.scenario);
  const formula = m.mode === "formula" || Boolean(m.lineItems?.length);
  const args = { ...preset, ...params };
  if (!formula) {
    // Apply legacy aliases at the override layer, before falling back to a preset.
    const aliases = { inst: "apiInstances", maxInstances: "apiInstances", sseHours: "activeHours", sse: "activeHours",
      streams: "concurrentStreams", ssd: "storageGb", orgs: "unitCount", valkey: "queueMode", stg: "stagingMode",
      gcsFrontend: "cdnFrontend", gcs: "cdnFrontend", armor: "wafEnabled", obs: "observabilityEnabled" };
    for (const [alias, key] of Object.entries(aliases)) {
      if (Object.hasOwn(params, alias) && !Object.hasOwn(params, key)) args[key] = params[alias];
    }
    if (params.staging !== undefined && params.stagingMode === undefined) {
      args.stagingMode = typeof params.staging === "boolean" ? params.staging ? "on" : "off" : null;
    }
  }
  const defaultTier = preset?.tier ?? (formula ? cm.current : cm.recommended)?.tier ?? cm.tiers[0]?.id;
  const tier = chooseTier(cm, params.tier || defaultTier, params);
  const inputs = data => formula ? formulaInputs(m, data) : managedInputs(m, cm.recommended, data);
  const values = inputs(args);
  const original = inputs(preset || {});
  const adjusted = Boolean(tier?.id !== defaultTier || Object.keys(values).some(k => values[k] !== original[k]));
  const result = formula ? {
    dimensions: values, billingModeApi: m.billingModeLabel || t.billingMetered, lineItems: formulaLines(m, values, tier),
  } : managedCost(m, values, tier, t);
  const missing = result.lineItems.flatMap(l => l.missing.map(label => l.id + " · " + label));
  if (!formula) missing.push(...managedGaps(values));
  if (formula && !m.lineItems?.length) missing.push("No line items");
  if (m.mode != null && !["managed", "formula"].includes(m.mode)) missing.push("Unsupported pricing model");
  if ((m.currency && m.currency !== "USD") || (m.period && m.period !== "month")) missing.push("Unsupported pricing units");
  const subtotal = result.lineItems.reduce((sum, l) => sum + (l.monthlyUsd ?? 0), 0);
  if (!Number.isSafeInteger(subtotal)) missing.push("Total out of range");
  const unitCount = formula ? (m.unitMetric?.dimensionId ? values[m.unitMetric.dimensionId] : 1) : values.unitCount;
  const unitMetricLabel = formula ? m.unitMetric?.label : m.labels?.unitMetricLabel;
  const total = missing.length ? null : subtotal;
  return {
    ...result, mode: formula ? "formula" : "managed", cloudName: m.cloudName || "Cloud",
    scenario: preset?.id || null, scenarioLabel: preset?.label || preset?.id || "Custom", adjusted,
    status: missing.length ? "INCOMPLETE" : "ESTIMATE", currency: "USD", period: "month", rounding: "nearest-dollar-per-line",
    inputs: values, assumptions: m.assumptions || [], missing, knownSubtotalUsd: subtotal, totalMonthlyUsd: total,
    unitCount, unitMetricLabel: unitMetricLabel || "unit",
    unitCostUsd: total != null && priceNumber(unitCount) && unitCount > 0 ? Number((total / unitCount).toFixed(2)) : null,
    tier: tier?.id || null, tierLabel: tier?.label || "", sla: tier?.sla || "", slaTier: tier?.slaTier || "unknown",
    ha: tier?.ha ?? null, availability: tier?.availability || availabilityFor(),
    narrative: priceText(spec.project?.costSummary) ? spec.project.costSummary : "",
  };
}

export function lineCalculation(line) {
  return line.terms.map(t => t.label + " " + (t.quantity ?? "?") + " × USD " + (t.unitPriceUsd ?? "unknown")).join(" + ");
}

// Validate authored claims against unmodified presets. A different override
// is a new estimate and does not change the contract for that preset.
export function pricingErrors(spec, estimate) {
  const errors = [];
  const cm = spec.capacityModel || spec.pgSimulatorDefaults;
  for (const tier of cm?.tiers || []) {
    const a = availabilityFor(tier);
    const label = "Tier " + tier.id + " ";
    if (a.conflict) errors.push(label + "has contradictory SLA statements.");
    if ((tier.hasSla != null && typeof tier.hasSla !== "boolean") || (tier.ha != null && typeof tier.ha !== "boolean") ||
        (tier.slaTier != null && !coverageTiers.includes(tier.slaTier))) errors.push(label + "has invalid coverage fields.");
    if (tier.agreement != null && (!coverageTiers.includes(tier.agreement.tier) || !priceText(tier.agreement.component) ||
        !priceText(tier.agreement.source))) errors.push(label + "agreement requires a tier, component and source.");
    if (a.measured && ![a.measured.value, a.measured.window, a.measured.source].every(priceText)) {
      errors.push(label + "measured availability needs a value, window and source.");
    }
    if (a.objective != null && !priceText(a.objective)) errors.push(label + "service objective needs a description.");
  }
  const m = spec.costModel;
  if (!m) return errors;
  if (m.linkInstanceCounts != null && (typeof m.linkInstanceCounts !== "boolean" || m.linkInstanceCounts &&
      (!cm || (cm.kind && cm.kind !== "connection-pool") || m.mode === "formula" || m.lineItems?.length))) {
    errors.push("linkInstanceCounts requires managed prices and a connection-pool capacity model.");
  }
  if (m.mode === "managed" && m.lineItems?.length) errors.push("Managed prices cannot also declare a formula.");
  for (const [key, value] of Object.entries(m)) {
    if ((key.endsWith("Usd") || key === "apiDoubleCpuMultiplier") && value != null && !priceNumber(value)) {
      errors.push("Invalid price or multiplier " + key);
    }
  }
  const ids = new Set();
  const dims = new Set();
  for (const d of m.dimensions || []) {
    if (!priceText(d.id) || dims.has(d.id) || ["scenario", "tier", "sla", "__proto__", "constructor"].includes(d.id)) {
      errors.push("Invalid or duplicate cost dimension " + d.id);
    }
    dims.add(d.id);
  }
  if (m.unitMetric?.dimensionId != null && !dims.has(m.unitMetric.dimensionId)) errors.push("Unknown cost unit dimension");
  for (const item of m.lineItems || []) {
    if (!priceText(item.id) || ids.has(item.id)) errors.push("Invalid or duplicate cost line " + item.id);
    ids.add(item.id);
    const references = [item.when?.dimension, item.dimension, ...(item.terms || []).flatMap(t => [t.dimension, t.multiplyByDimension])];
    for (const ref of references) if (ref != null && !dims.has(ref)) errors.push("Unknown cost dimension " + ref);
  }
  const presets = new Map();
  for (const scenario of m.scenarios || []) {
    if (!priceText(scenario.id) || presets.has(scenario.id)) errors.push("Invalid or duplicate cost scenario " + scenario.id);
    presets.set(scenario.id, estimate(spec, { scenario: scenario.id }));
  }
  if (!presets.size) presets.set(null, estimate(spec));
  for (const [id, result] of presets) {
    if (result.status !== "ESTIMATE") errors.push("Incomplete estimate for " + (id || "default") + " · " + result.missing.join(", "));
  }
  if (m.assumptions != null && (!Array.isArray(m.assumptions) || !m.assumptions.every(priceText))) errors.push("Expected costModel.assumptions to be a list of text.");
  for (const c of m.estimates || []) {
    const res = presets.get(c.scenario);
    if (!res || !c.scenario || c.currency !== res.currency || c.period !== res.period || c.rounding !== res.rounding) {
      errors.push("Cost claim needs a named scenario, USD, month and nearest-dollar-per-line rounding.");
      continue;
    }
    const total = res.totalMonthlyUsd;
    const exact = Number.isSafeInteger(c.total) && c.min === undefined && c.max === undefined && total === c.total;
    const range = c.total === undefined && [c.min, c.max].every(n => Number.isSafeInteger(n) && n >= 0) &&
      c.min <= total && total <= c.max;
    if (total == null || !(exact || range)) errors.push("Cost claim for " + c.scenario + " disagrees with the rounded line items.");
  }
  return errors;
}
