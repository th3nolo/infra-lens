import { operationReview } from "./operations.mjs";
import { describeWork, workFor, workMatches, workOpen } from "./work-items.mjs";
import { assessmentView, decisionCounts, urgentVerifications } from "./assessment.mjs";
import { capacityTestResult, modelEstimate } from "./performance.mjs";
import { reviewSections, sectionText } from "./review-scope.mjs";
import { availabilityFor, availabilityText, costHeadline, lineCalculation, priceScenario } from "./pricing.mjs";

/**
 * Universal, zero-dependency, browser- and Node-compatible infrastructure analysis core.
 * Single Source of Truth shared identically by:
 *   1. Node engine / UNIX CLI (`src/engine.mjs`, `bin/infra-lens.mjs`)
 *   2. Local stdio MCP server (`src/mcp-server.mjs`)
 *   3. Standalone Visual Infra Studio HTML (`src/ui-template.mjs`)
 */

export const CORE_I18N = {
  en: {
    mdTitle: (name, org) => `# Infrastructure Analysis — ${name}${org ? ` (${org})` : ""}`,
    findingsTitle: "Findings & Risk Matrix",
    findingsCols: ["ID", "Sev", "Repo", "Category", "Finding", "Evidence", "Action"],
    scalingTitle: "Stateless vs. Stateful & Capacity Plan",
    scalingCols: ["Component", "Classification", "State Held", "Horizontal Scaling", "Decoupling Blocker"],
    multicloudTitle: "Multi-Cloud Comparison",
    multicloudCols: ["Cloud", "Compute", "Scale-to-Zero", "Datastore", "Queue / Messaging", "Est. Cost"],
    iamTitle: "Service Account Separation (Least Privilege)",
    iamCols: ["Service Account", "Workload", "IAM Roles", "Secrets", "Must Not Have"],
    complianceTitle: "Data Protection, Privacy & Contractual Safeguards",
    selfHostedTitle: "Self-Hosted & Graduation Playbook",
    internalsTitle: "Service Internals (C4 Level 3)",
    internalsCols: ["Component", "Kind", "Status", "Tech / Role", "Evidence"],
    flowsTitle: "Numbered Flow Walkthroughs",
    flowsCols: ["Step", "View", "Level", "Route", "Label", "Note"],
    capacityOverflow: (limit, excess, unit) => `Modeled peak exceeds the ${limit} ${unit} limit by ${excess}. Test the peak workload and rolling deployment.`,
    capacityTight: (rem, unit) => `The model leaves ${rem} ${unit} below the limit. Check the reserve under load.`,
    capacitySafe: (rem, unit) => `The model leaves ${rem} ${unit} of headroom at the assumed peak.`,
    slaNone: "No SLA (Best-effort)",
    slaZonal: "Zonal SLA",
    slaRegional: "Regional HA",
    stateStateless: "Stateless",
    stateNearly: "Nearly Stateless",
    stateStateful: "Stateful",
    readinessOk: "Ready",
    readinessWarn: "Conditional",
    readinessCritical: "Blocked",
    defaultDbName: "Primary Database",
    defaultApiName: "Application API",
    defaultWorkerName: "Background Workers",
    defaultQueueBaseName: "Queue / Cache (Single Node)",
    defaultQueueHaName: "Queue / Cache (HA Replica)",
    defaultEdgeName: "Edge / Load Balancer",
    defaultWafName: "Edge WAF / Rate Limiting",
    defaultFrontendCdnName: "Frontend (Static Storage + CDN)",
    defaultFrontendContainerName: "Frontend (Container Service)",
    defaultObsName: "Observability (Logs + Traces + Metrics)",
    defaultSecurityName: "KMS + Secrets + Container Registry",
    defaultStagingName: "Staging Environment",
    billingInstance: "instance-based",
    billingRequest: "request-based",
    billingMetered: "usage-metered",
  },
  es: {
    mdTitle: (name, org) => `# Análisis de Infraestructura — ${name}${org ? ` (${org})` : ""}`,
    findingsTitle: "Matriz de Hallazgos y Riesgos",
    findingsCols: ["ID", "Sev", "Repo", "Categoría", "Hallazgo", "Evidencia", "Acción"],
    scalingTitle: "Stateless vs. Stateful y Pruebas de Capacidad",
    scalingCols: ["Componente", "Clasificación", "Estado", "Escalado Horizontal", "Bloqueante"],
    multicloudTitle: "Comparativa Multi-Cloud",
    multicloudCols: ["Cloud", "Cómputo", "Scale-to-Zero", "Base de Datos", "Colas / Mensajería", "Costo Est."],
    iamTitle: "Separación de Service Accounts (Mínimo Privilegio)",
    iamCols: ["Service Account", "Carga", "Roles IAM", "Secretos", "Prohibido"],
    complianceTitle: "Protección Contractual y GDPR",
    selfHostedTitle: "Playbook Self-Hosted y Graduación a Cloud",
    internalsTitle: "Service Internals (C4 Level 3)",
    internalsCols: ["Componente", "Tipo", "Estado", "Tecnología / Rol", "Evidencia"],
    flowsTitle: "Flujos Paso a Paso",
    flowsCols: ["Paso", "Vista", "Nivel", "Ruta", "Etiqueta", "Nota"],
    capacityOverflow: (limit, excess, unit) => `El pico estimado supera el límite de ${limit} ${unit} por ${excess}. Comprueba la carga máxima durante el despliegue.`,
    capacityTight: (rem, unit) => `El modelo deja ${rem} ${unit} de margen. Comprueba la reserva bajo carga.`,
    capacitySafe: (rem, unit) => `El modelo deja ${rem} ${unit} de margen para el pico estimado.`,
    slaNone: "Sin SLA (Best-effort)",
    slaZonal: "SLA Zonal",
    slaRegional: "HA Regional",
    stateStateless: "Stateless",
    stateNearly: "Casi Stateless",
    stateStateful: "Stateful",
    readinessOk: "Apto",
    readinessWarn: "Condicional",
    readinessCritical: "No apto aún",
    defaultDbName: "Base de Datos Principal",
    defaultApiName: "API de Aplicación",
    defaultWorkerName: "Workers en Segundo Plano",
    defaultQueueBaseName: "Colas / Caché (Nodo único)",
    defaultQueueHaName: "Colas / Caché (Réplica HA)",
    defaultEdgeName: "Edge / Balanceador",
    defaultWafName: "WAF / Rate Limiting en Borde",
    defaultFrontendCdnName: "Frontend (Estáticos + CDN)",
    defaultFrontendContainerName: "Frontend (Contenedor)",
    defaultObsName: "Observabilidad (Logs + Trazas + Métricas)",
    defaultSecurityName: "KMS + Secretos + Registro de Imágenes",
    defaultStagingName: "Entorno de Staging",
    billingInstance: "por instancia",
    billingRequest: "por petición",
    billingMetered: "por consumo",
  },
};

export function getLocale(spec) {
  const raw = String(spec?.locale || spec?.project?.locale || "en").toLowerCase();
  return raw.startsWith("es") ? "es" : "en";
}

export function getT(spec) {
  return CORE_I18N[getLocale(spec)] || CORE_I18N.en;
}

export function classifySlaTier(tier) {
  return availabilityFor(tier || {}).provider.tier;
}

function normalizeTier(t) {
  const availability = availabilityFor(t);
  const slaTier = availability.provider.tier;
  const limit = Number(t.maxCapacity ?? t.maxConnections);
  return {
    ...t, availability, slaTier, hasSla: slaTier === "unknown" ? null : slaTier !== "none",
    maxCapacity: limit, maxConnections: Number(t.maxConnections ?? limit),
  };
}

export function classifyStatefulness(row) {
  const canonical = String(row?.statefulness || "").toLowerCase();
  if (["stateless", "nearly-stateless", "stateful"].includes(canonical)) return canonical;
  const txt = String(row?.classification || "").trim();
  if (/^(casi|nearly|mostly|semi)[\s-]*stateless/i.test(txt)) return "nearly-stateless";
  if (/^stateless/i.test(txt)) return "stateless";
  if (/^stateful/i.test(txt)) return "stateful";
  return "stateful";
}

export function classifyChecklistPriority(item) {
  const canonical = String(item?.priority || item?.severity || "").toLowerCase();
  if (["critical", "high", "medium", "low"].includes(canonical)) return canonical;
  const tag = String(item?.tag || "").toLowerCase();
  if (/crit|crít|p0|blocker|bloq/.test(tag)) return "critical";
  if (/high|alto|alta|p1/.test(tag)) return "high";
  if (/low|bajo|baja|p3/.test(tag)) return "low";
  return "medium";
}

export function classifyGdprCategory(entry) {
  const canonical = String(entry?.category || "").toLowerCase();
  if (canonical) return canonical;
  const area = String(entry?.area || "");
  if (/dsar|portabil|access|acceso|export/i.test(area)) return "dsar";
  if (/eras|supresi|olvido|delet|redact/i.test(area)) return "erasure";
  if (/retent|retenci|minimiz|ttl|purg/i.test(area)) return "retention";
  if (/audit|auditor|log/i.test(area)) return "audit";
  if (/residenc|transfer|scc|region/i.test(area)) return "residency";
  if (/encrypt|cifr|isolat|aislam/i.test(area)) return "encryption";
  return "general";
}

export function normalizeCapacityModel(spec) {
  if (spec?.capacityModel && typeof spec.capacityModel === "object") {
    const cm = spec.capacityModel;
    const tiers = (cm.tiers || []).map(normalizeTier);
    return {
      kind: cm.kind || "connection-pool",
      title: cm.title || "Capacity Simulator",
      subtitle: cm.subtitle || "Peak capacity and rolling deploy headroom",
      unit: cm.unit || (cm.kind === "serverless-concurrency" ? "concurrent executions" : cm.kind === "k8s-replicas" ? "vCPU cores" : "connections"),
      rollingMultiplier: Number(cm.rollingMultiplier ?? 2),
      adminReserve: Number(cm.adminReserve ?? (cm.kind === "connection-pool" ? 5 : 0)),
      listenLabel: cm.listenLabel || "",
      listenLegend: cm.listenLegend || "",
      apiLabel: cm.apiLabel || "API",
      workerLabel: cm.workerLabel || "Worker",
      jobLabel: cm.jobLabel || "Batch / Migrate Job",
      tiers,
      current: cm.current || {},
      recommended: cm.recommended || cm.current || {},
      formulaDescription: cm.formulaDescription || "",
      customMetrics: cm.customMetrics || [],
    };
  }

  const pg = spec?.pgSimulatorDefaults;
  if (pg && typeof pg === "object") {
    const tiers = (pg.tiers || []).map(normalizeTier);
    return {
      kind: "connection-pool",
      title: pg.title || "Database Connection Pool Simulator",
      subtitle: pg.subtitle || "Peak connections during simultaneous rolling deploy",
      unit: pg.unit || "connections",
      rollingMultiplier: Number(pg.rollingMultiplier ?? 2),
      adminReserve: Number(pg.adminReserve ?? 5),
      listenLabel: pg.listenLabel || "",
      listenLegend: pg.listenLegend || "",
      apiLabel: pg.apiLabel || "API",
      workerLabel: pg.workerLabel || "Worker",
      jobLabel: pg.jobLabel || "Migrate / CLI Job",
      tiers,
      current: { workerInstances: 1, ...(pg.current || {}) },
      recommended: { workerInstances: 1, ...(pg.recommended || pg.current || {}) },
      formulaDescription: pg.formulaDescription || "",
      customMetrics: [],
    };
  }

  return { tiers: [], current: {}, recommended: {} };
}

export function queryNodes(spec, { env, status, repo } = {}) {
  const envs = spec.environments || {};
  const envKey = env || spec.defaultEnv || Object.keys(envs)[0];
  const envObj = envs[envKey];
  if (!envObj) {
    throw new Error(`Unknown environment "${envKey}". Available: ${Object.keys(envs).join(", ")}`);
  }
  const nodes = (envObj.nodes || []).filter((n) => {
    if (status && n.status !== status) return false;
    if (repo && String(n.repo || "").toLowerCase() !== String(repo).toLowerCase()) return false;
    return true;
  });
  return {
    project: spec.project?.name || "Project",
    environment: envKey,
    environmentName: envObj.name,
    count: nodes.length,
    nodes,
  };
}

export function queryFindings(spec, { sev, repo, category, node, profile, env, decision, priority, includeResolved } = {}) {
  spec = assessmentView(spec, { profile, env });
  const active = spec.activeAssessment;
  const source = active && includeResolved ? [...spec.findings, ...active.excluded] : spec.findings || [];
  const items = source.filter((f) => {
    if (decision && f.assessment?.status !== decision) return false;
    if (priority && f.assessment?.priority !== priority) return false;
    if (sev && f.sev !== sev) return false;
    if (repo && String(f.repo || "").toLowerCase() !== String(repo).toLowerCase()) return false;
    if (category && !String(f.category || "").toLowerCase().includes(String(category).toLowerCase())) return false;
    if (node && !(f.nodeIds || []).includes(node)) return false;
    return true;
  });
  return {
    project: spec.project?.name || "Project",
    total: items.length,
    ...(active ? { profile: active.id, profiles: active.profiles, outsideScope: active.outsideScope, dispositions: active.counts } : {}),
    ...(active || spec.scanMeta?.snapshotId ? { decisions: decisionCounts(items), urgentVerifications: urgentVerifications(items) } : {}),
    summary: {
      critical: items.filter((f) => f.sev === "critical").length,
      high: items.filter((f) => f.sev === "high").length,
      medium: items.filter((f) => f.sev === "medium").length,
      low: items.filter((f) => f.sev === "low").length,
    },
    findings: items.map(f => f.operation ? { ...f, operationReview: operationReview(f.operation) } : f),
  };
}

export function simulateCapacity(spec, params = {}) {
  const t = getT(spec);
  const cm = normalizeCapacityModel(spec);
  if (!cm.tiers.length) return { status: "NOT_ASSESSED", reason: "No capacity tiers were supplied." };
  const defaults = cm.current || {};
  const tierId = params.tier || defaults.tier || cm.tiers[0].id;
  const tier = cm.tiers.find((x) => x.id === tierId);
  if (params.tier && !tier) {
    throw new Error(`Unknown tier "${params.tier}". Available tiers in spec: ${cm.tiers.map((x) => x.id).join(", ")}`);
  }
  const activeTier = tier || cm.tiers[0];
  const limit = Number(activeTier.maxCapacity ?? activeTier.maxConnections ?? 100);
  const reserve = Number(cm.adminReserve ?? 0);
  const effectiveLimit = Math.max(0, limit - reserve);

  if (cm.kind === "serverless-concurrency") {
    const rps = Number(params.rps ?? defaults.rps ?? 100);
    const avgDurationMs = Number(params.avgDurationMs ?? defaults.avgDurationMs ?? 120);
    const burstFactor = Number(params.burstFactor ?? defaults.burstFactor ?? 3);
    const queueWorkers = Number(params.queueWorkers ?? defaults.queueWorkers ?? 10);
    const httpConcurrency = Math.ceil(rps * (avgDurationMs / 1000) * burstFactor);
    const totalPeak = httpConcurrency + queueWorkers;
    const headroom = limit - totalPeak;
    const utilizationPct = Math.round((totalPeak / limit) * 100);
    const overflow = totalPeak > limit;
    const status = overflow ? "OVERFLOW" : totalPeak > effectiveLimit || utilizationPct >= 75 ? "TIGHT" : "SAFE";
    return {
      basis: "model",
      kind: cm.kind,
      unit: cm.unit,
      tier: activeTier.id,
      tierLabel: activeTier.label,
      sla: activeTier.sla || "",
      slaTier: activeTier.slaTier,
      hasSla: activeTier.hasSla,
      ha: activeTier.availability.ha,
      availability: activeTier.availability,
      inputs: { rps, avgDurationMs, burstFactor, queueWorkers },
      breakdown: {
        httpConcurrency,
        queueWorkers,
        adminReserve: reserve,
        headroom,
      },
      totalPeak,
      totalPeakConnections: totalPeak,
      maxCapacity: limit,
      maxConnections: limit,
      effectiveLimit,
      utilizationPct,
      status,
      verdict: overflow
        ? t.capacityOverflow(limit, totalPeak - limit, cm.unit)
        : status === "TIGHT"
          ? t.capacityTight(headroom, cm.unit)
          : t.capacitySafe(headroom, cm.unit),
    };
  }

  if (cm.kind === "k8s-replicas") {
    const serviceCount = Number(params.serviceCount ?? defaults.serviceCount ?? 6);
    const replicasPerService = Number(params.replicasPerService ?? defaults.replicasPerService ?? 2);
    const cpuPerPod = Number(params.cpuPerPod ?? defaults.cpuPerPod ?? 0.5);
    const surgePct = Number(params.surgePct ?? defaults.surgePct ?? 25);
    const steadyPods = serviceCount * replicasPerService;
    const surgePods = Math.ceil(steadyPods * (surgePct / 100));
    const totalPods = steadyPods + surgePods;
    const steadyCpu = Number((steadyPods * cpuPerPod).toFixed(2));
    const surgeCpu = Number((surgePods * cpuPerPod).toFixed(2));
    const totalPeak = Number((steadyCpu + surgeCpu).toFixed(2));
    const headroom = Number((limit - totalPeak).toFixed(2));
    const utilizationPct = Math.round((totalPeak / limit) * 100);
    const overflow = totalPeak > limit;
    const status = overflow ? "OVERFLOW" : totalPeak > effectiveLimit || utilizationPct >= 75 ? "TIGHT" : "SAFE";
    return {
      basis: "model",
      kind: cm.kind,
      unit: cm.unit,
      tier: activeTier.id,
      tierLabel: activeTier.label,
      sla: activeTier.sla || "",
      slaTier: activeTier.slaTier,
      hasSla: activeTier.hasSla,
      ha: activeTier.availability.ha,
      availability: activeTier.availability,
      inputs: { serviceCount, replicasPerService, cpuPerPod, surgePct },
      breakdown: {
        steadyPods,
        surgePods,
        totalPods,
        steadyCpu,
        surgeCpu,
        adminReserve: reserve,
        headroom,
      },
      totalPeak,
      totalPeakConnections: totalPeak,
      maxCapacity: limit,
      maxConnections: limit,
      effectiveLimit,
      utilizationPct,
      status,
      verdict: overflow
        ? t.capacityOverflow(limit, Number((totalPeak - limit).toFixed(2)), cm.unit)
        : status === "TIGHT"
          ? t.capacityTight(headroom, cm.unit)
          : t.capacitySafe(headroom, cm.unit),
    };
  }

  if (cm.kind === "custom") {
    const demand = Number(params.demand ?? defaults.demand ?? 50);
    const burstMultiplier = Number(params.burstMultiplier ?? defaults.burstMultiplier ?? 1.5);
    const totalPeak = Math.ceil(demand * burstMultiplier);
    const headroom = limit - totalPeak;
    const utilizationPct = Math.round((totalPeak / limit) * 100);
    const overflow = totalPeak > limit;
    const status = overflow ? "OVERFLOW" : totalPeak > effectiveLimit || utilizationPct >= 75 ? "TIGHT" : "SAFE";
    return {
      basis: "model",
      kind: cm.kind,
      unit: cm.unit,
      tier: activeTier.id,
      tierLabel: activeTier.label,
      sla: activeTier.sla || "",
      slaTier: activeTier.slaTier,
      hasSla: activeTier.hasSla,
      ha: activeTier.availability.ha,
      availability: activeTier.availability,
      inputs: { demand, burstMultiplier },
      breakdown: { demand, burstMultiplier, adminReserve: reserve, headroom },
      totalPeak,
      totalPeakConnections: totalPeak,
      maxCapacity: limit,
      maxConnections: limit,
      effectiveLimit,
      utilizationPct,
      status,
      verdict: overflow
        ? t.capacityOverflow(limit, totalPeak - limit, cm.unit)
        : status === "TIGHT"
          ? t.capacityTight(headroom, cm.unit)
          : t.capacitySafe(headroom, cm.unit),
    };
  }

  // Default: connection-pool (PostgreSQL, MySQL, SQL Server, Oracle, etc.)
  const mult = cm.rollingMultiplier;
  const maxInstances = Number(params.maxInstances ?? params.apiInstances ?? defaults.maxInstances ?? 1);
  const workerInstances = Number(params.workerInstances ?? defaults.workerInstances ?? 1);
  const apiPool = Number(params.apiPool ?? defaults.apiPool ?? 5);
  const workerPool = Number(params.workerPool ?? defaults.workerPool ?? 5);
  const jobPool = Number(params.jobPool ?? defaults.jobPool ?? 2);
  const listenPerApi = Number(params.listenConnectionsPerApi ?? defaults.listenConnectionsPerApi ?? 0);

  const apiPoolRolling = mult * maxInstances * apiPool;
  const listenRolling = mult * maxInstances * listenPerApi;
  const apiRollingConnections = apiPoolRolling + listenRolling;
  const workerRollingConnections = mult * workerInstances * workerPool;
  const totalPeakConnections = apiRollingConnections + workerRollingConnections + jobPool;
  const headroom = limit - totalPeakConnections;
  const usableHeadroom = effectiveLimit - totalPeakConnections;
  const utilizationPct = Math.round((totalPeakConnections / limit) * 100);
  const overflow = totalPeakConnections > limit;
  const status = overflow ? "OVERFLOW" : totalPeakConnections > effectiveLimit || utilizationPct >= 75 ? "TIGHT" : "SAFE";

  return {
    basis: "model",
    kind: "connection-pool",
    unit: cm.unit,
    tier: activeTier.id,
    tierLabel: activeTier.label,
    sla: activeTier.sla || "",
    slaTier: activeTier.slaTier,
    hasSla: activeTier.hasSla,
    ha: activeTier.availability.ha,
    availability: activeTier.availability,
    inputs: { maxInstances, workerInstances, apiPool, workerPool, jobPool, listenPerApi, rollingMultiplier: mult },
    breakdown: {
      apiPoolRolling,
      listenRolling,
      apiRollingConnections,
      workerRollingConnections,
      jobConnections: jobPool,
      adminReserve: reserve,
      adminHeadroom: headroom,
      usableHeadroom,
    },
    totalPeak: totalPeakConnections,
    totalPeakConnections,
    maxCapacity: limit,
    maxConnections: limit,
    effectiveLimit,
    utilizationPct,
    status,
    verdict: overflow
      ? t.capacityOverflow(limit, totalPeakConnections - limit, cm.unit)
      : status === "TIGHT"
        ? t.capacityTight(headroom, cm.unit)
        : t.capacitySafe(headroom, cm.unit),
  };
}

export function estimateCost(spec, params = {}) {
  return priceScenario(spec, params, normalizeCapacityModel(spec), getT(spec));
}

export function queryScaling(spec, { tier, env, profile } = {}) {
  const { activeAssessment, scaling = {} } = assessmentView(spec, { profile, env });
  const cm = spec.capacityModel || spec.pgSimulatorDefaults;
  const selected = {
    tier: tier || (spec.costModel && estimateCost(spec).tier) || cm?.current?.tier || cm?.tiers?.[0]?.id || null,
    environment: env || activeAssessment?.environment ||
      (activeAssessment?.profiles?.length === 1 ? activeAssessment.profiles[0].environment : null),
  };
  return {
    statelessMatrix: [], stages: [], ...scaling, selected,
    capacityTests: (scaling.capacityTests || []).map(plan => capacityTestResult(plan, selected)),
    estimates: (scaling.estimates || []).map(modelEstimate),
  };
}

export function queryClouds(spec, { cloud } = {}) {
  const mc = spec.multicloud || { scaleToZeroVerdict: {}, providers: [] };
  const providers = cloud
    ? (mc.providers || []).filter((p) => String(p.id || "").toLowerCase() === String(cloud).toLowerCase())
    : (mc.providers || []);
  return { scaleToZeroVerdict: mc.scaleToZeroVerdict || {}, providers };
}

export function queryIam(spec) {
  return spec.iamAndNetwork || { ilbVerdict: {}, separationPrinciples: [], serviceAccounts: [] };
}

export function queryCompliance(spec, { area } = {}) {
  const c = spec.compliance || {};
  if (!area || area === "all") return c;
  const key = String(area).toLowerCase();
  if (key === "gdpr") return { gdprScorecard: c.gdprScorecard || [], notApplicable: c.notApplicable || null };
  if (key === "dsar") {
    return {
      gdprScorecard: (c.gdprScorecard || []).filter((x) => {
        const cat = classifyGdprCategory(x);
        return cat === "dsar" || cat === "erasure" || cat === "retention";
      }),
    };
  }
  if (key === "reprocessing") return { reprocessingRisks: c.reprocessingRisks || [] };
  if (key === "customers") return { customerReadiness: c.customerReadiness || [] };
  if (key === "contracts") return { contractualChecklist: c.contractualChecklist || [] };
  return c;
}

export function queryChecklist(spec, { status, profile, env } = {}) {
  spec = assessmentView(spec, { profile, env });
  const list = (spec.checklist || []).filter((i) => {
    if (status === "done") return i.done === true;
    if (status === "pending") return !i.done;
    return true;
  });
  return { total: list.length, items: list };
}

export function querySelfHosted(spec) {
  if (Array.isArray(spec.selfHosted?.operations)) {
    return { ...spec.selfHosted, operations: spec.selfHosted.operations.map(step => ({ ...step, review: operationReview(step) })) };
  }
  return spec.selfHosted || {
    notApplicable: null,
    ingressOptions: [],
    addOnServices: [],
    bareMetalChecklist: [],
    graduationTriggers: [],
  };
}

function csvCell(v) {
  const value = String(v ?? "").replace(/[\r\n]+/g, " ");
  const s = /^\s*[=+@-]/.test(value) ? "'" + value : value;
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Resolves either a top-level environment (`spec.environments[viewKey]`)
 * or a C4 child view (`spec.views[viewKey]`). Returns null if not found.
 */
export function getView(spec, viewKey) {
  if (!spec || !viewKey) return null;
  const env = spec.environments?.[viewKey];
  if (env) {
    return {
      ...env,
      id: viewKey,
      kind: "environment",
      level: env.level || "L2",
      title: env.title || env.name || viewKey,
      name: env.name || env.title || viewKey,
    };
  }
  const view = spec.views?.[viewKey];
  if (view) {
    return {
      ...view,
      id: view.id || viewKey,
      kind: "view",
      level: view.level || "L3",
      title: view.title || view.name || viewKey,
      name: view.name || view.title || viewKey,
    };
  }
  return null;
}

function summarizeChildViewCounts(spec, childViewId) {
  const childView = spec?.views?.[childViewId];
  if (!childView) {
    return { internalNodeCount: 0, boundaryNodeCount: 0, totalNodeCount: 0, internalEdgeCount: 0, level: "L3" };
  }
  const nodes = childView.nodes || [];
  const edges = childView.edges || [];
  const boundaryNodeCount = nodes.filter((n) => Boolean(n.external)).length;
  return {
    internalNodeCount: nodes.length - boundaryNodeCount,
    boundaryNodeCount,
    totalNodeCount: nodes.length,
    internalEdgeCount: edges.length,
    level: childView.level || "L3",
  };
}

/**
 * Lists all nodes with a `childViewId` (recursively across arbitrary nesting depth).
 * Pass `envKey` to scope to a single environment (or view), or omit to scan all environments.
 */
export function listDrillableNodes(spec, envKey) {
  if (!spec) return [];
  const results = [];
  const visitedViews = new Set();

  const walkView = (rootEnv, currentViewId, nodes, depth) => {
    for (const n of nodes || []) {
      if (!n.childViewId) continue;
      const childView = spec.views?.[n.childViewId];
      if (!childView) continue;
      const counts = summarizeChildViewCounts(spec, n.childViewId);
      results.push({
        env: rootEnv,
        parentViewId: currentViewId,
        nodeId: n.id,
        label: n.label || n.id,
        childViewId: n.childViewId,
        internalNodeCount: counts.internalNodeCount,
        boundaryNodeCount: counts.boundaryNodeCount,
        totalNodeCount: counts.totalNodeCount,
        internalEdgeCount: counts.internalEdgeCount,
        level: childView.level || (depth === 1 ? "L3" : `L${depth + 2}`),
        depth,
      });
      if (!visitedViews.has(n.childViewId)) {
        visitedViews.add(n.childViewId);
        walkView(rootEnv, n.childViewId, childView.nodes || [], depth + 1);
      }
    }
  };

  if (envKey) {
    const startView = getView(spec, envKey);
    if (!startView) return [];
    const rootEnv = startView.kind === "view" ? (startView.parentEnv || envKey) : envKey;
    visitedViews.add(envKey);
    walkView(rootEnv, envKey, startView.nodes || [], 1);
    return results;
  }

  for (const [ek, env] of Object.entries(spec.environments || {})) {
    walkView(ek, ek, env.nodes || [], 1);
  }
  return results;
}

function buildBreadcrumbs(spec, targetViewId, fallbackEnvKey) {
  const views = spec?.views || {};
  const envs = spec?.environments || {};
  const parentLinkByChild = new Map();

  for (const [ek, env] of Object.entries(envs)) {
    for (const n of env.nodes || []) {
      if (n.childViewId && !parentLinkByChild.has(n.childViewId)) {
        parentLinkByChild.set(n.childViewId, { parentViewId: ek, parentKind: "environment", node: n });
      }
    }
  }
  for (const [vk, v] of Object.entries(views)) {
    for (const n of v.nodes || []) {
      if (n.childViewId && !parentLinkByChild.has(n.childViewId)) {
        parentLinkByChild.set(n.childViewId, { parentViewId: vk, parentKind: "view", node: n });
      }
    }
  }

  const chain = [];
  const seen = new Set();
  let curId = targetViewId;

  while (curId && !seen.has(curId)) {
    seen.add(curId);
    const v = views[curId];
    if (!v) break;
    const link = parentLinkByChild.get(curId);
    chain.unshift({
      kind: "view",
      viewId: curId,
      nodeId: link?.node?.id || v.parentNodeId || null,
      label: link?.node?.label || v.title || curId,
      title: v.title || v.name || curId,
      level: v.level || "L3",
    });

    if (link) {
      if (link.parentKind === "environment") {
        const envObj = envs[link.parentViewId];
        chain.unshift({
          kind: "environment",
          viewId: link.parentViewId,
          nodeId: null,
          label: envObj?.shortName || envObj?.name || link.parentViewId,
          title: envObj?.name || link.parentViewId,
          level: envObj?.level || "L2",
        });
        break;
      }
      curId = link.parentViewId;
    } else {
      const envKey = v.parentEnv || fallbackEnvKey;
      if (envKey && envs[envKey]) {
        const envObj = envs[envKey];
        chain.unshift({
          kind: "environment",
          viewId: envKey,
          nodeId: null,
          label: envObj.shortName || envObj.name || envKey,
          title: envObj.name || envKey,
          level: envObj.level || "L2",
        });
      }
      break;
    }
  }
  return chain;
}

/**
 * Resolves the C4 Level 3+ internal architecture of a drillable service node (or explicit child viewId).
 */
export function getNodeInternals(spec, envKey, nodeId, viewId) {
  const envs = spec?.environments || {};
  const views = spec?.views || {};
  let resolvedEnvKey = envKey || spec?.defaultEnv || Object.keys(envs)[0] || null;
  let targetViewId = viewId || null;
  let parentNode = null;

  if (targetViewId && views[targetViewId]) {
    const v = views[targetViewId];
    if (!envKey && v.parentEnv) resolvedEnvKey = v.parentEnv;
    const lookupNodeId = nodeId || v.parentNodeId;
    if (lookupNodeId) {
      const envNodes = envs[resolvedEnvKey]?.nodes || [];
      parentNode = envNodes.find((n) => n.id === lookupNodeId) || null;
      if (!parentNode) {
        for (const otherView of Object.values(views)) {
          const hit = (otherView.nodes || []).find((n) => n.id === lookupNodeId && n.childViewId === targetViewId);
          if (hit) {
            parentNode = hit;
            break;
          }
        }
      }
    }
  } else if (nodeId) {
    const scopeView = getView(spec, resolvedEnvKey);
    if (scopeView) {
      parentNode = (scopeView.nodes || []).find((n) => n.id === nodeId) || null;
      if (parentNode?.childViewId) {
        targetViewId = parentNode.childViewId;
      } else {
        const matchedEntry = Object.entries(views).find(
          ([, v]) => v.parentEnv === resolvedEnvKey && v.parentNodeId === nodeId,
        );
        if (matchedEntry) targetViewId = matchedEntry[0];
      }
    }
  }

  const rawView = targetViewId ? views[targetViewId] : null;
  if (!rawView) {
    return {
      found: false,
      envKey: resolvedEnvKey,
      parentNode,
      viewId: targetViewId,
      view: null,
      breadcrumbs: [],
      internalNodes: [],
      boundaryNodes: [],
      edges: [],
      linkedFindings: [],
      nestedDrillables: [],
    };
  }

  const view = getView(spec, targetViewId);
  const allNodes = view.nodes || [];
  const internalNodes = allNodes.filter((n) => !n.external);
  const boundaryNodes = allNodes.filter((n) => Boolean(n.external));
  const edges = view.edges || [];
  const breadcrumbs = buildBreadcrumbs(spec, targetViewId, resolvedEnvKey);

  const relevantIds = new Set(allNodes.map((n) => n.id));
  if (parentNode?.id) relevantIds.add(parentNode.id);
  if (view.parentNodeId) relevantIds.add(view.parentNodeId);

  const linkedFindings = (spec.findings || []).filter((f) =>
    (f.nodeIds || []).some((nid) => relevantIds.has(nid)),
  );

  const nestedDrillables = allNodes
    .filter((n) => n.childViewId && views[n.childViewId])
    .map((n) => {
      const counts = summarizeChildViewCounts(spec, n.childViewId);
      return {
        env: resolvedEnvKey,
        parentViewId: targetViewId,
        nodeId: n.id,
        label: n.label || n.id,
        childViewId: n.childViewId,
        internalNodeCount: counts.internalNodeCount,
        boundaryNodeCount: counts.boundaryNodeCount,
        totalNodeCount: counts.totalNodeCount,
        internalEdgeCount: counts.internalEdgeCount,
        level: counts.level,
      };
    });

  return {
    found: true,
    envKey: resolvedEnvKey,
    parentNode,
    viewId: targetViewId,
    view,
    breadcrumbs,
    internalNodes,
    boundaryNodes,
    edges,
    linkedFindings,
    nestedDrillables,
  };
}

/**
 * Lists all numbered flow walkthroughs defined in `spec.flowSteps`.
 */
export function listFlows(spec) {
  return Object.entries(spec?.flowSteps || {}).map(([key, flow]) => ({
    key,
    title: flow?.title || spec?.flowLabels?.[key] || key,
    description: flow?.description || spec?.flowDescriptions?.[key] || "",
    stepCount: Array.isArray(flow?.steps) ? flow.steps.length : 0,
  }));
}

/**
 * Returns an ordered numbered flow walkthrough with resolved human labels and view metadata.
 */
export function getFlowWalkthrough(spec, flowKey) {
  const flows = spec?.flowSteps || {};
  const availableFlows = Object.keys(flows);
  const resolvedKey = flowKey || availableFlows[0] || null;
  const flow = resolvedKey ? flows[resolvedKey] : null;
  if (!flow) {
    return {
      found: false,
      flowKey: resolvedKey,
      availableFlows,
      title: "",
      description: "",
      stepCount: 0,
      steps: [],
    };
  }

  const ordered = [...(flow.steps || [])].sort((a, b) => Number(a.step ?? 0) - Number(b.step ?? 0));
  const steps = ordered.map((s) => {
    const view = getView(spec, s.viewId);
    const nodes = view?.nodes || [];
    const fromNode = nodes.find((n) => n.id === s.from);
    const toNode = nodes.find((n) => n.id === s.to);
    const isChildView = view?.kind === "view";
    return {
      step: Number(s.step),
      viewId: s.viewId,
      viewKind: view?.kind || "unknown",
      viewLevel: view?.level || (isChildView ? "L3" : "L2"),
      viewTitle: view?.title || view?.name || s.viewId,
      isChildView,
      parentEnv: isChildView ? (view?.parentEnv || null) : s.viewId,
      parentNodeId: isChildView ? (view?.parentNodeId || null) : null,
      from: s.from,
      fromLabel: fromNode?.label || s.from,
      fromExternal: Boolean(fromNode?.external),
      to: s.to,
      toLabel: toNode?.label || s.to,
      toExternal: Boolean(toNode?.external),
      label: s.label || "",
      note: s.note || "",
    };
  });

  return {
    found: true,
    flowKey: resolvedKey,
    availableFlows,
    title: flow.title || spec?.flowLabels?.[resolvedKey] || resolvedKey,
    description: flow.description || spec?.flowDescriptions?.[resolvedKey] || "",
    stepCount: steps.length,
    steps,
  };
}

function computeViewDelta(viewA, viewB) {
  const mapA = new Map((viewA?.nodes || []).map((n) => [n.id, n]));
  const mapB = new Map((viewB?.nodes || []).map((n) => [n.id, n]));

  const addedNodes = [];
  const removedNodes = [];
  const changedNodes = [];

  for (const [id, nB] of mapB) {
    if (!mapA.has(id)) {
      addedNodes.push({
        id,
        label: nB.label,
        sub: nB.sub,
        status: nB.status,
        role: nB.role,
        tech: nB.tech,
        ...(nB.external ? { external: true } : {}),
      });
    } else {
      const nA = mapA.get(id);
      const changes = [];
      for (const field of ["label", "sub", "status", "badge", "role", "tech", "scaling"]) {
        if ((nA[field] || "") !== (nB[field] || "")) {
          changes.push({ field, from: nA[field] || "", to: nB[field] || "" });
        }
      }
      if (Boolean(nA.external) !== Boolean(nB.external)) {
        changes.push({ field: "external", from: Boolean(nA.external), to: Boolean(nB.external) });
      }
      if (changes.length > 0) {
        changedNodes.push({
          id,
          label: nB.label,
          statusFrom: nA.status,
          statusTo: nB.status,
          ...(nB.external ? { external: true } : {}),
          changes,
        });
      }
    }
  }
  for (const [id, nA] of mapA) {
    if (!mapB.has(id)) {
      removedNodes.push({
        id,
        label: nA.label,
        sub: nA.sub,
        status: nA.status,
        role: nA.role,
        ...(nA.external ? { external: true } : {}),
      });
    }
  }

  const eMapA = new Map((viewA?.edges || []).map((e) => [graphEdgeKey(e), e]));
  const eMapB = new Map((viewB?.edges || []).map((e) => [graphEdgeKey(e), e]));
  const addedEdges = [];
  const removedEdges = [];
  const changedEdges = [];

  for (const [k, eB] of eMapB) {
    if (!eMapA.has(k)) {
      addedEdges.push({ from: eB.from, to: eB.to, label: eB.label, tone: eB.tone || "default" });
    } else {
      const eA = eMapA.get(k);
      if ((eA.label || "") !== (eB.label || "") || (eA.tone || "") !== (eB.tone || "")) {
        changedEdges.push({
          from: eB.from,
          to: eB.to,
          labelFrom: eA.label || "",
          labelTo: eB.label || "",
          toneFrom: eA.tone || "default",
          toneTo: eB.tone || "default",
        });
      }
    }
  }
  for (const [k, eA] of eMapA) {
    if (!eMapB.has(k)) {
      removedEdges.push({ from: eA.from, to: eA.to, label: eA.label, tone: eA.tone || "default" });
    }
  }

  const totalChanges =
    addedNodes.length +
    removedNodes.length +
    changedNodes.length +
    addedEdges.length +
    removedEdges.length +
    changedEdges.length;

  return {
    addedNodes,
    removedNodes,
    changedNodes,
    addedEdges,
    removedEdges,
    changedEdges,
    summary: {
      addedNodes: addedNodes.length,
      removedNodes: removedNodes.length,
      changedNodes: changedNodes.length,
      addedEdges: addedEdges.length,
      removedEdges: removedEdges.length,
      changedEdges: changedEdges.length,
      totalChanges,
    },
  };
}

/**
 * Generic structural diff between ANY two views (top-level environments OR L3/L4 child views).
 */
export function diffViews(spec, fromViewKey, toViewKey) {
  const availableEnvs = Object.keys(spec?.environments || {});
  const availableViews = Object.keys(spec?.views || {});
  const allAvailable = [...availableEnvs, ...availableViews];
  const aKey = fromViewKey || allAvailable[0];
  const bKey = toViewKey || allAvailable[allAvailable.length - 1];
  const viewA = getView(spec, aKey);
  const viewB = getView(spec, bKey);
  if (!viewA) throw new Error(`Unknown source view "${aKey}". Available: ${allAvailable.join(", ")}`);
  if (!viewB) throw new Error(`Unknown target view "${bKey}". Available: ${allAvailable.join(", ")}`);

  const delta = computeViewDelta(viewA, viewB);
  const impactedNodeIds = new Set([
    ...delta.addedNodes.map((n) => n.id),
    ...delta.removedNodes.map((n) => n.id),
    ...delta.changedNodes.map((n) => n.id),
  ]);
  if (delta.summary.totalChanges > 0) {
    if (viewA.parentNodeId) impactedNodeIds.add(viewA.parentNodeId);
    if (viewB.parentNodeId) impactedNodeIds.add(viewB.parentNodeId);
  }
  const affectedFindings = (spec.findings || []).filter((f) =>
    (f.nodeIds || []).some((nid) => impactedNodeIds.has(nid)),
  );

  return {
    exportKind: "infra-view-diff",
    schemaVersion: spec.schemaVersion || spec.specVersion || "2.1.0",
    project: spec.project,
    fromView: {
      key: aKey,
      kind: viewA.kind,
      level: viewA.level,
      title: viewA.title,
      parentEnv: viewA.parentEnv || null,
      parentNodeId: viewA.parentNodeId || null,
      bannerText: viewA.bannerText || "",
      nodeCount: (viewA.nodes || []).length,
    },
    toView: {
      key: bKey,
      kind: viewB.kind,
      level: viewB.level,
      title: viewB.title,
      parentEnv: viewB.parentEnv || null,
      parentNodeId: viewB.parentNodeId || null,
      bannerText: viewB.bannerText || "",
      nodeCount: (viewB.nodes || []).length,
    },
    summary: {
      ...delta.summary,
      affectedFindings: affectedFindings.length,
    },
    addedNodes: delta.addedNodes,
    removedNodes: delta.removedNodes,
    changedNodes: delta.changedNodes,
    addedEdges: delta.addedEdges,
    removedEdges: delta.removedEdges,
    changedEdges: delta.changedEdges,
    affectedFindings,
  };
}

export function diffEnvironments(spec, fromKey, toKey) {
  const envs = spec.environments || {};
  const keys = Object.keys(envs);
  const aKey = fromKey || keys[0];
  const bKey = toKey || keys[keys.length - 1];
  const envA = envs[aKey];
  const envB = envs[bKey];
  if (!envA) throw new Error(`Unknown source environment "${aKey}". Available: ${keys.join(", ")}`);
  if (!envB) throw new Error(`Unknown target environment "${bKey}". Available: ${keys.join(", ")}`);

  const mapA = new Map((envA.nodes || []).map((n) => [n.id, n]));
  const mapB = new Map((envB.nodes || []).map((n) => [n.id, n]));
  const delta = computeViewDelta(envA, envB);
  const { addedNodes, removedNodes, changedNodes, addedEdges, removedEdges, changedEdges } = delta;

  const internalDiffs = {};
  const views = spec.views || {};
  for (const [id, nB] of mapB) {
    if (!mapA.has(id)) continue;
    const nA = mapA.get(id);
    const fromViewId = nA.childViewId && views[nA.childViewId] ? nA.childViewId : null;
    const toViewId = nB.childViewId && views[nB.childViewId] ? nB.childViewId : null;
    if (!fromViewId && !toViewId) continue;
    const childDelta = computeViewDelta(
      fromViewId ? views[fromViewId] : { nodes: [], edges: [] },
      toViewId ? views[toViewId] : { nodes: [], edges: [] },
    );
    internalDiffs[id] = {
      fromViewId,
      toViewId,
      addedNodes: childDelta.addedNodes,
      removedNodes: childDelta.removedNodes,
      changedNodes: childDelta.changedNodes,
      addedEdges: childDelta.addedEdges,
      removedEdges: childDelta.removedEdges,
      changedEdges: childDelta.changedEdges,
      summary: childDelta.summary,
    };
  }

  const impactedNodeIds = new Set([
    ...addedNodes.map((n) => n.id),
    ...removedNodes.map((n) => n.id),
    ...changedNodes.map((n) => n.id),
    ...Object.keys(internalDiffs),
  ]);
  const affectedFindings = (spec.findings || []).filter((f) =>
    (f.nodeIds || []).some((nid) => impactedNodeIds.has(nid)),
  );
  const rationale = (spec.decisionRationale || []).filter(
    (r) => !r.appliesTo || r.appliesTo.includes(bKey) || r.appliesTo.includes(`${aKey}->${bKey}`),
  );

  return {
    exportKind: "infra-env-diff",
    schemaVersion: spec.schemaVersion || spec.specVersion || "2.0.0",
    project: spec.project,
    fromEnv: { key: aKey, name: envA.name, bannerText: envA.bannerText, nodeCount: (envA.nodes || []).length },
    toEnv: { key: bKey, name: envB.name, bannerText: envB.bannerText, nodeCount: (envB.nodes || []).length },
    summary: {
      addedNodes: addedNodes.length,
      removedNodes: removedNodes.length,
      changedNodes: changedNodes.length,
      addedEdges: addedEdges.length,
      removedEdges: removedEdges.length,
      changedEdges: changedEdges.length,
      affectedFindings: affectedFindings.length,
      internalDiffNodes: Object.keys(internalDiffs).length,
    },
    addedNodes,
    removedNodes,
    changedNodes,
    addedEdges,
    removedEdges,
    changedEdges,
    internalDiffs,
    affectedFindings,
    decisionRationale: rationale,
    checklist: spec.checklist || [],
    suggestedAgentPrompt: `Review the architectural diff from "${envA.name}" (${aKey}) to "${envB.name}" (${bKey}) for ${spec.project?.name || "this project"}. Update the relevant ADR(s), IaC/proxy configs, and prerequisites to reflect the ${addedNodes.length} added nodes, ${changedNodes.length} modified components, ${Object.keys(internalDiffs).length} service internal diffs, and ${affectedFindings.length} linked findings.`,
  };
}

export function generateTickets(spec, { sev, repo, profile, env, fromEnv, toEnv, owner, scope, workType, format = "json" } = {}) {
  spec = assessmentView(spec, { profile, env });
  const projectKey = spec.project?.issuePrefix || (spec.project?.id || "INFRA").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "INFRA";
  const projectName = spec.project?.name || "Project";

  let findings = spec.findings || [];
  let diffSummary = null;
  if (fromEnv && toEnv) {
    const diff = diffEnvironments(spec, fromEnv, toEnv);
    findings = diff.affectedFindings;
    diffSummary = `${diff.fromEnv.key} -> ${diff.toEnv.key}`;
  }
  findings = findings.filter((f) => {
    if (sev && f.sev !== sev) return false;
    if (repo && String(f.repo || "").toLowerCase() !== String(repo).toLowerCase()) return false;
    return workOpen(f);
  });

  const prioMap = { critical: "Highest", high: "High", medium: "Medium", low: "Low" };
  const linearPrioMap = { critical: 1, high: 2, medium: 3, low: 4 };

  const tickets = [];
  for (const f of findings) {
    const work = workFor(spec, f);
    if (!workMatches(work, { owner, scope, workType })) continue;
    // The scanner's file label stops at the line. Use the structured
    // location to distinguish native occurrences on that same line.
    const site = f.evidence;
    const evidence = f.category === "Native code" && site?.kind === "present" &&
      typeof site.file === "string" && site.file &&
      Number.isInteger(site.line) && site.line > 0 && Number.isInteger(site.column) && site.column > 0
      ? `${site.file}:${site.line}:${site.column}`
      : f.file || "Project scope";
    const decision = f.assessment;
    const priority = decision?.priority || f.sev;
    const labels = [...new Set(["infra-audit", priority, decision?.status, f.repo, "work-" + work.workType,
      "owner-" + work.owner, "scope-" + work.scope, ...(f.nodeIds || []).map(n => "node:" + n)].filter(Boolean))];
    const searched = site?.kind === "absent" ? site.scope : null;
    const operation = f.operation ? operationReview(f.operation) : null;
    const checks = [...work.checks];
    if (evidence !== f.file) checks.push("Record what was verified against `" + evidence + "`.");
    const desc = [
      "## " + projectName + (diffSummary ? " · " + diffSummary : ""),
      "- **Finding ID:** " + f.id,
      "- " + describeWork(work),
      work.uncertainty,
      spec.activeAssessment && "Deployment profile · " + spec.activeAssessment.id,
      searched ? "Searched scope · " + searched.fileCount + " files · " + (searched.globs || []).join(", ") +
        " · " + searched.pattern + " · anchor " + evidence : "- **Code Evidence:** `" + evidence + "`",
      decision?.evidence?.revision && "Revision · " + decision.evidence.revision,
      decision?.rationale, decision?.condition, decision?.requirement, decision?.demonstrated,
      f.impact, work.adrRef && "Decision record · " + work.adrRef,
      !decision && f.fix && "Proposed action · " + f.fix,
      operation && "Operational guidance · " + operation.summary,
      "## Completion checks",
      ...checks.map(check => "- [ ] " + check),
    ].filter(Boolean).join("\n");

    tickets.push({
      ...work, checks, searchedScope: searched || null,
      ...(operation ? { operation: f.operation, operationReview: operation } : {}),
      seq: tickets.length + 1,
      workId: projectKey + "/" + (f.origin?.ref || f.id),
      projectKey,
      findingId: f.id,
      issueType: work.workType === "defect" ? "Bug" : "Task",
      priority: prioMap[priority] || "Medium",
      linearPriority: linearPrioMap[priority] || 3,
      ...(decision ? { decision: decision.status, originalSeverity: f.sev } : {}),
      summary: `[${projectKey}][${f.id}] ${f.title}`,
      components: f.work ? [work.component] : f.nodeIds || [],
      componentString: work.component,
      repo: f.repo,
      category: f.category,
      evidence,
      labels,
      description: desc,
    });
  }

  if (format === "jira-csv") {
    const cols = ["Issue Type", "Summary", "Priority", "Components", "Labels", "Description"];
    const rows = tickets.map((t) =>
      [t.issueType, t.summary, t.priority, t.componentString, t.labels.join(" "), t.description].map(csvCell).join(","),
    );
    return [cols.join(","), ...rows].join("\n") + "\n";
  }

  if (format === "linear-csv") {
    const cols = ["Title", "Description", "Priority", "Labels", "Status"];
    const rows = tickets.map((t) =>
      [t.summary, t.description, t.linearPriority, t.labels.join(", "), "Backlog"].map(csvCell).join(","),
    );
    return [cols.join(","), ...rows].join("\n") + "\n";
  }

  if (format === "md") {
    return tickets
      .map((t) => `### ${t.summary}\n- **Type:** ${t.issueType} | **Priority:** ${t.priority} | **Components:** \`${t.componentString}\`\n- **Labels:** ${t.labels.map((l) => `\`${l}\``).join(", ")}\n\n${t.description}`)
      .join("\n\n---\n\n") + "\n";
  }

  return {
    project: projectName,
    projectKey,
    scope: diffSummary || scope || "all",
    total: tickets.length,
    tickets,
  };
}

export function searchSpec(spec, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return { query: "", totalHits: 0, hits: [] };
  const hits = [];

  for (const [envKey, env] of Object.entries(spec.environments || {})) {
    for (const n of env.nodes || []) {
      const hay = `${n.id} ${n.label} ${n.sub} ${n.role} ${n.tech} ${n.scaling} ${n.notes} ${(n.files || []).join(" ")}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({ kind: "node", scope: envKey, id: n.id, status: n.status, title: n.label, detail: n.notes });
      }
    }
  }
  for (const [viewId, view] of Object.entries(spec.views || {})) {
    for (const n of view.nodes || []) {
      const hay = `${n.id} ${n.label} ${n.sub} ${n.role} ${n.tech} ${n.scaling} ${n.notes} ${(n.files || []).join(" ")}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({ kind: "internal_node", scope: viewId, id: n.id, status: n.status, title: n.label, detail: n.notes || n.role || "" });
      }
    }
  }
  for (const [flowKey, flow] of Object.entries(spec.flowSteps || {})) {
    for (const s of flow.steps || []) {
      const hay = `${flowKey} ${flow.title || ""} ${s.viewId} ${s.from} ${s.to} ${s.label} ${s.note}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({ kind: "flow_step", scope: flowKey, id: `${flowKey}#${s.step}`, status: s.viewId, title: s.label || `${s.from} -> ${s.to}`, detail: s.note || "" });
      }
    }
  }
  for (const f of spec.findings || []) {
    const where = f.file || "Project scope";
    const hay = `${f.id} ${f.sev} ${f.repo} ${f.category} ${f.title} ${where} ${f.impact} ${f.fix} ${f.assessment?.status || ""} ${f.assessment?.check || ""} ${f.subject?.entry || ""}`.toLowerCase();
    if (hay.includes(q)) {
      hits.push({ kind: "finding", scope: f.repo, id: f.id, status: f.assessment?.status || f.sev, title: f.title, detail: `${where} — ${f.assessment?.check || f.fix}` });
    }
  }
  for (const sa of spec.iamAndNetwork?.serviceAccounts || []) {
    const hay = JSON.stringify(sa).toLowerCase();
    if (hay.includes(q)) {
      hits.push({ kind: "service_account", scope: "iam", id: sa.name, status: "iam", title: sa.workload, detail: (sa.roles || []).join(", ") });
    }
  }
  for (const g of spec.compliance?.gdprScorecard || []) {
    const hay = JSON.stringify(g).toLowerCase();
    if (hay.includes(q)) {
      hits.push({ kind: "compliance", scope: "gdpr", id: g.area, status: g.status, title: g.area, detail: g.gap });
    }
  }
  for (const ct of spec.compliance?.contractualChecklist || []) {
    const hay = JSON.stringify(ct).toLowerCase();
    if (hay.includes(q)) {
      hits.push({ kind: "contract", scope: "legal", id: ct.item, status: "required", title: ct.item, detail: ct.why });
    }
  }
  for (const p of spec.multicloud?.providers || []) {
    const hay = JSON.stringify(p).toLowerCase();
    if (hay.includes(q)) {
      hits.push({ kind: "cloud", scope: p.id, id: p.id, status: p.monthlyEst, title: p.name, detail: p.verdict });
    }
  }
  return { query, totalHits: hits.length, hits };
}

export function exportSingleEnvironment(spec, envKey) {
  const envs = spec.environments || {};
  const key = envKey || spec.defaultEnv || Object.keys(envs)[0];
  const env = envs[key];
  if (!env) throw new Error(`Unknown environment "${key}". Available: ${Object.keys(envs)[0] ? Object.keys(envs).join(", ") : "(none)"}`);
  const nodeIds = new Set((env.nodes || []).map((n) => n.id));
  return {
    exportKind: "infra-single-env",
    schemaVersion: spec.schemaVersion || "2.0.0",
    project: spec.project,
    environmentKey: key,
    environment: env,
    findings: (spec.findings || []).filter((f) => (f.nodeIds || []).some((id) => nodeIds.has(id))),
    checklist: spec.checklist || [],
    decisionRationale: (spec.decisionRationale || []).filter((r) => !r.appliesTo || r.appliesTo.includes(key)),
    iamAndNetwork: spec.iamAndNetwork || {},
    compliance: spec.compliance || {},
  };
}

// A legacy build link may have a physical location but no quoted line.
// Never promote a label, a target file or an explicitly inferred link into
// a declaration. The browser and the server both read the saved spec only.
function edgeReference(edge) {
  const e = edge.evidence;
  if (edge.inferred || e?.kind === "absent" || e?.kind === "inferred") return null;
  if (e && typeof e.file === "string" && e.file.trim() && Number.isSafeInteger(e.line) && e.line > 0) return e;
  const legacy = typeof edge.file === "string" && edge.file.match(/^(.+):([1-9]\d*)$/);
  return legacy && Number.isSafeInteger(Number(legacy[2]))
    ? { file: legacy[1], line: Number(legacy[2]), kind: edge.kind || "declaration" } : null;
}

function citationRank(edge) {
  const ref = edgeReference(edge);
  if (!ref) return 0;
  return typeof ref.excerpt === "string" && ref.excerpt.trim() ? 2 : 1;
}

export function edgeProvenance(edge) {
  const call = edge.sourceCall;
  if (!edge.inferred && call?.kind === "direct-qualified-go-call" && call.direction === "caller-to-target" &&
      Array.isArray(call.sites) && call.sites[0]?.file && Number.isSafeInteger(call.sites[0].line) && call.sites[0].line > 0 &&
      call.definition?.file && Number.isSafeInteger(call.definition.line) && call.definition.line > 0) {
    return {
      sourceCall: call, reference: { ...call.sites[0], kind: call.kind },
      inferred: false, reason: "Recorded direct syntactic call; build selection and runtime unverified.",
    };
  }
  const build = edge.buildResolution === "declared-default" && edge.definitions?.length
    ? { buildResolution: edge.buildResolution, definitions: edge.definitions, source: edge.source } : {};
  const ref = edgeReference(edge);
  const { revision, declarationBlob, targetBlob } = edge.pinnedBuild || {};
  const pin = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  if (ref && edge.buildResolution === "reviewed-firefox-source" && edge.sourceWitness?.activation === "unknown" &&
      [revision, declarationBlob, targetBlob].every(value => typeof value === "string" && pin.test(value))) {
    return { reference: { file: ref.file, line: ref.line, kind: "source-call" },
      buildResolution: edge.buildResolution, pinnedBuild: { revision, declarationBlob, targetBlob },
      source: edge.source, sourceWitness: edge.sourceWitness,
      reason: "Reviewed source witness; configured build activation and execution are unknown.", inferred: false };
  }
  if (ref && edge.buildResolution === "declared-moz-build" &&
      [revision, declarationBlob, targetBlob].every(value => typeof value === "string" && pin.test(value))) {
    return { reference: { file: ref.file, line: ref.line, kind: ref.kind || "build" },
      buildResolution: edge.buildResolution, pinnedBuild: { revision, declarationBlob, targetBlob }, source: edge.source,
      reason: "Pinned static declaration; configured build activation was not evaluated.", inferred: false };
  }
  if (ref && typeof ref.excerpt === "string" && ref.excerpt.trim()) {
    return { ...build, evidence: { ...ref, kind: ref.kind || "declaration" } };
  }
  if (ref) {
    return {
      ...build,
      reference: { file: ref.file, line: ref.line, kind: ref.kind || "declaration" },
      reason: ref.excerptUnavailable || "Impact inferred from a recorded reference with no excerpt in this snapshot.",
      inferred: true,
    };
  }
  const reason = typeof edge.reason === "string" && edge.reason.trim()
    ? edge.reason : "This snapshot links the nodes without recording a source declaration.";
  return { reason, inferred: true };
}

function describeHop({ via, hop, direction, edge }) {
  const { from, to, label = "" } = edge;
  return { via, hop, direction, edgeLabel: label, edge: { from, to, label }, ...edgeProvenance(edge) };
}

// Follow callers and downstream targets separately. Each predecessor points
// one hop nearer the origin in the same pass. Keep one result per node even
// on cycles, without copying an entire path into every descendant.
export function computeBlastRadius(spec, viewKey, nodeId) {
  const resolvedKey = viewKey || spec?.defaultEnv || Object.keys(spec?.environments || {})[0] || null;
  const view = getView(spec, resolvedKey);
  const nodes = view?.nodes || [];
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const originNode = nodeId ? nodeMap.get(nodeId) : null;
  const notVerifiedReason = "no dependents observed";
  if (!originNode) {
    return {
      found: false, viewKey: resolvedKey, origin: null,
      directImpacted: [], transitiveImpacted: [], impactedNodeIds: [], impactedEdgeKeys: [],
      unaffectedNodeIds: [], notVerified: nodes.map(n => n.id), notVerifiedReason: "origin not found",
      linkedFindings: [], childViewImpacts: [],
      summary: {
        directCount: 0, transitiveCount: 0, totalImpacted: 0, unaffectedCount: 0,
        notVerifiedCount: nodes.length, findingCount: 0, severity: "low",
      },
    };
  }

  const outEdges = new Map(nodes.map(n => [n.id, []]));
  const inEdges = new Map(nodes.map(n => [n.id, []]));
  const hasDependents = new Set();
  for (const e of view.edges || []) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to) || e.from === e.to) continue;
    outEdges.get(e.from).push(e);
    inEdges.get(e.to).push(e);
    // Capturing source is optional. Turning quotes off cannot change the
    // graph or erase the fact that a declaration was located.
    if (edgeReference(e)) hasDependents.add(e.to);
  }
  const notVerified = nodes.filter(n => !hasDependents.has(n.id)).map(n => n.id);
  const impactedEdgeSet = new Set();
  const impactMap = new Map();
  const alternate = new Map();
  function walk(direction, adjacency, nextKey) {
    const queue = [nodeId];
    const visited = new Map([[nodeId, { hop: 0 }]]);
    for (let i = 0; i < queue.length; i++) {
      const via = queue[i];
      const hop = visited.get(via).hop + 1;
      for (const edge of adjacency.get(via)) {
        const next = edge[nextKey];
        const known = visited.get(next);
        if (known && known.hop < hop) continue;
        impactedEdgeSet.add(edge.from + "->" + edge.to);
        if (known) {
          // Parallel edges and diamonds keep all shortest keys. Prefer a
          // citation for the representative hop, then preserve input order.
          if (citationRank(edge) <= citationRank(known.edge)) continue;
        } else queue.push(next);
        visited.set(next, { via, hop, direction, edge });
      }
    }
    visited.delete(nodeId);
    for (const [id, rec] of visited) {
      const prev = impactMap.get(id);
      if (!prev) impactMap.set(id, rec);
      else if (rec.hop < prev.hop) {
        alternate.set(id, prev);
        impactMap.set(id, rec);
      } else alternate.set(id, rec);
    }
  }
  walk("upstream", inEdges, "from");
  walk("downstream", outEdges, "to");

  const directImpacted = [];
  const transitiveImpacted = [];
  const impactedSet = new Set([nodeId, ...impactMap.keys()]);
  const findingsByNode = new Map();
  const seenFindingIds = new Set();
  const sevRank = { critical: 0, high: 1, medium: 2, low: 3 };
  const linkedFindings = (spec?.findings || [])
    .filter(f => {
      if (!f || seenFindingIds.has(f.id) || !Array.isArray(f.nodeIds) || !f.nodeIds.some(id => impactedSet.has(id))) return false;
      seenFindingIds.add(f.id);
      return true;
    })
    .sort((a, b) => (sevRank[a.sev] ?? 9) - (sevRank[b.sev] ?? 9));
  for (const f of linkedFindings) {
    for (const id of new Set(f.nodeIds)) {
      if (!impactedSet.has(id)) continue;
      if (!findingsByNode.has(id)) findingsByNode.set(id, []);
      findingsByNode.get(id).push({ id: f.id, sev: f.sev });
    }
  }
  function describeNode(n) {
    const owner = n.owner || n.owners;
    const contact = Array.isArray(owner) ? owner.filter(x => typeof x === "string").join(" ") : owner;
    return {
      id: n.id, label: n.label || n.id, status: n.status || "ok",
      owner: typeof contact === "string" && contact.trim() || "no owner recorded",
      ...(n.ownerSource ? { ownerSource: n.ownerSource } : {}),
      findings: findingsByNode.get(n.id) || [],
    };
  }
  for (const n of nodes) {
    const rec = impactMap.get(n.id);
    if (!rec) continue;
    const row = { ...describeNode(n), ...describeHop(rec) };
    // A shared predecessor on a cycle may be closer in the other direction.
    // Preserve both witnesses so readers can stay on the same directed walk.
    if (alternate.has(n.id)) row.alternateHop = describeHop(alternate.get(n.id));
    (rec.hop === 1 ? directImpacted : transitiveImpacted).push(row);
  }
  transitiveImpacted.sort((a, b) => a.hop - b.hop);
  const impactedNodeIds = [nodeId, ...directImpacted.map(x => x.id), ...transitiveImpacted.map(x => x.id)];
  const unaffectedNodeIds = nodes.filter(n => !impactedSet.has(n.id) && hasDependents.has(n.id)).map(n => n.id);
  const impactedEdgeKeys = [...impactedEdgeSet];

  // Child view impacts for any impacted node (including origin) that drills into spec.views
  const views = spec?.views || {};
  const childViewImpacts = [];
  for (const nid of impactedNodeIds) {
    const n = nodeMap.get(nid);
    if (n?.childViewId && views[n.childViewId]) {
      const childView = views[n.childViewId];
      const internalCount = (childView.nodes || []).filter((cn) => !cn.external).length;
      childViewImpacts.push({
        nodeId: n.id,
        viewId: n.childViewId,
        label: n.label || n.id,
        internalCount,
      });
    }
  }

  const directCount = directImpacted.length;
  const transitiveCount = transitiveImpacted.length;
  const totalImpacted = impactedNodeIds.length;
  const unaffectedCount = unaffectedNodeIds.length;
  const findingCount = linkedFindings.length;
  const impactedRatio = nodes.length > 0 ? totalImpacted / nodes.length : 0;

  let severity = "low";
  if (
    originNode.status === "critical" ||
    linkedFindings.some((f) => f.sev === "critical") ||
    (impactedRatio >= 0.5 && directCount + transitiveCount >= 2)
  ) {
    severity = "critical";
  } else if (
    originNode.status === "warn" ||
    linkedFindings.some((f) => f.sev === "high") ||
    directCount + transitiveCount >= 3
  ) {
    severity = "high";
  } else if (directCount + transitiveCount >= 1 || findingCount > 0) {
    severity = "medium";
  }

  return {
    found: true,
    viewKey: resolvedKey,
    origin: {
      ...describeNode(originNode),
      sub: originNode.sub || "",
      external: Boolean(originNode.external),
    },
    directImpacted,
    transitiveImpacted,
    impactedNodeIds,
    impactedEdgeKeys,
    unaffectedNodeIds,
    notVerified,
    notVerifiedReason,
    linkedFindings,
    childViewImpacts,
    summary: {
      directCount,
      transitiveCount,
      totalImpacted,
      unaffectedCount,
      notVerifiedCount: notVerified.length,
      findingCount,
      severity,
    },
  };
}

// Preserve every finding in the spec and in explicit full exports. A
// short report lists representative locations rather than entire files.
// Build display rows only. Consumers that export tickets or compare scans
// must keep using the original findings in their original order.
export function groupNativeFindings(findings) {
  const rows = [];
  const groups = new Map();
  for (const finding of findings) {
    const ev = finding.evidence;
    if (finding.operation || finding.work || finding.category !== "Native code" || ev?.kind !== "present" || !ev.file ||
        !Number.isInteger(ev.line) || ev.line < 1 || !/^[a-zA-Z_]\w*\(\)$/.test(ev.detail)) {
      rows.push({ first: finding });
      continue;
    }
    const key = JSON.stringify([finding.repo, ev.file, ev.detail]);
    let group = groups.get(key);
    if (!group) {
      group = { first: finding, sites: [], lines: new Set(), levels: new Map() };
      rows.push(group);
      groups.set(key, group);
    }
    group.sites.push(finding);
    group.lines.add(ev.line);
    group.levels.set(finding.sev, (group.levels.get(finding.sev) || 0) + 1);
  }
  return rows;
}

function findingCell(value) {
  return String(value ?? "").replace(/[\r\n]/g, " ").replace(/\|/g, "\\|");
}

function nativeSummary(groups, es) {
  const shown = groups.sort((a, b) => b.sites.length - a.sites.length).slice(0, 200);
  const total = groups.reduce((n, g) => n + g.sites.length, 0);
  const lines = [
    es ? "### Código nativo por archivo y API" : "### Native code by file and API",
    "",
    es ? total + " apariciones en " + groups.length + " grupos. Se muestran " + shown.length + "."
       : total + " occurrences in " + groups.length + " groups. Showing " + shown.length + ".",
    es ? "Hasta tres posiciones por grupo. Usa `export-md --full-findings` para ver cada ID y ubicación."
       : "Up to three positions per group. Use `export-md --full-findings` for every ID and location.",
    "",
    es ? "| Gravedad | API | Repo | Archivo | Apariciones | Líneas | Muestra (línea:columna) |"
       : "| Severity | API | Repo | File | Occurrences | Lines | Sample (line:column) |",
    "| --- | --- | --- | --- | ---: | ---: | --- |",
  ];
  for (const { first, sites, levels, lines: distinct } of shown) {
    const severity = [...levels].map(([level, count]) => levels.size === 1 ? level : level + " × " + count).join(", ");
    const sample = sites.slice(0, 3).map(({ evidence: e }) => e.line + (e.column ? ":" + e.column : "")).join(", ");
    const cells = [severity, first.evidence.detail, first.repo, first.evidence.file, sites.length, distinct.size, sample];
    lines.push("| " + cells.map(findingCell).join(" | ") + " |");
  }
  return lines;
}

function groupedFindings(findings, es) {
  const groups = new Map();
  for (const f of findings) {
    const rule = f.rule?.id || f.title;
    const id = JSON.stringify([f.sev, f.category, rule]);
    if (!groups.has(id)) groups.set(id, { rule: f.title || rule, sev: f.sev, count: 0, samples: [] });
    const group = groups.get(id);
    // Keep the readable title unless the same rule has several distinct titles.
    if (group.rule !== f.title) group.rule = rule;
    group.count++;
    const ref = f.evidence?.kind === "present" && f.evidence.line
      ? f.evidence.file + ":" + f.evidence.line : f.file || f.evidence?.file;
    if (ref && group.samples.length < 3 && !group.samples.includes(ref)) group.samples.push(ref);
  }

  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  const ordered = [...groups.values()].sort((a, b) =>
    (rank[a.sev] ?? 4) - (rank[b.sev] ?? 4) || b.count - a.count);
  const shown = ordered.slice(0, 100);
  return [
    es ? "Para ver todos los hallazgos, usa `export-md --full-findings`."
      : "Use `export-md --full-findings` for the complete findings table.",
    ...(shown.length === groups.size ? [] : [es
      ? "Se muestran 100 de " + groups.size + " grupos."
      : "Showing 100 of " + groups.size + " groups."]),
    "",
    es ? "| Gravedad | Regla | Casos | Ejemplos |" : "| Severity | Rule | Count | Sample locations |",
    "| --- | --- | ---: | --- |",
    ...shown.map(g => ["", findingCell(g.sev), findingCell(g.rule), g.count, g.samples.map(findingCell).join(", "), ""].join(" | ").trim()),
  ];
}

export function exportMarkdown(spec, { fullFindings = false, profile, env, cost = {}, tier } = {}) {
  spec = assessmentView(spec, { profile, env });
  const t = getT(spec);
  const lines = [];
  lines.push(t.mdTitle(spec.project?.name || "Project", spec.project?.org || ""));
  lines.push("");
  if (spec.project?.subtitle) lines.push(`> ${spec.project.subtitle}`);
  lines.push("");

  if (spec.project?.kind) {
    const ar = spec.project.appliedRules || {};
    const applied = Array.isArray(ar.applied) && ar.applied.length ? ar.applied.join(", ") : "none";
    const skipped = Array.isArray(ar.skipped) && ar.skipped.length
      ? ar.skipped.map((s) => (typeof s === "string" ? s : `${s.rule} (${s.reason})`)).join("; ")
      : "none";
    lines.push(`- **Repository Kind:** \`${spec.project.kind}\`${spec.project.kindSignal ? ` — ${spec.project.kindSignal}` : ""}`);
    lines.push(`- **Rules Applied:** ${applied}`);
    if (skipped !== "none") lines.push(`- **Rules Skipped:** ${skipped}`);
    lines.push("");
  }

  const active = spec.activeAssessment;
  if (active || spec.scanMeta?.snapshotId) {
    const counts = active?.counts || decisionCounts(spec.findings || []);
    lines.push("## Deployment assessment", "");
    for (const p of active?.profiles || []) {
      lines.push("- **" + findingCell(p.id) + "** · " + [p.environment, p.role, p.component, p.entry, p.artifact, p.exposure, p.workload, p.stage, p.availability, p.recovery, p.retention].filter(Boolean).map(findingCell).join(" · "));
    }
    lines.push("", Object.entries(counts).map(([label, n]) => label + " " + n).join(" · "), "");
    lines.push("Urgent checks within the verification total · " + urgentVerifications(spec.findings || []), "");
    if (active) lines.push(active.outsideScope + " repository observations outside this selection. The original scan retains them.", "");
    if (spec.scanMeta?.snapshotId) lines.push("Snapshot `" + spec.scanMeta.snapshotId + "` · Scanner build `" + (spec.scanMeta.toolBuild || "unknown") + "`", "");
    for (const f of [...(spec.findings || []), ...(active?.excluded || [])]) {
      if (!f.assessment || (!fullFindings && f.category === "Native code")) continue;
      const a = f.assessment;
      lines.push("- **" + findingCell(f.id) + " · " + a.status + "** (" + a.confidence + " confidence, " + a.priority + " priority, " +
        (f.origin?.kind || "unknown origin") + ") " + findingCell(a.rationale) + " " + findingCell(a.condition) +
        " " + findingCell(a.mitigation) + " " + findingCell(a.check) +
        (a.evidence?.file ? " · " + findingCell([a.evidence.repo, a.evidence.file, a.evidence.revision].filter(Boolean).join(" · ")) : "") +
        (a.counterEvidence || []).map(c => " · Counterevidence " + findingCell([c.repo, c.file, c.revision].filter(Boolean).join(" · "))).join("") +
        (f.origin?.refs?.length ? " · " + f.origin.refs.join(", ") : "") +
        (f.decisions && Object.keys(f.decisions).length > 1 ? " · " + Object.entries(f.decisions).map(([id, d]) => id + " " + d.status).join(", ") : ""));
    }
    lines.push("");
  }
  if (spec.reviewScope) {
    lines.push("## Review scope", "", "Intended use · " + findingCell(spec.reviewScope.role), "");
    for (const s of reviewSections(spec)) lines.push("- " + findingCell(sectionText(s)));
    lines.push("");
  }
  const price = estimateCost(spec, cost);
  if (spec.costModel || spec.project?.costSummary) {
    lines.push("## Monthly cost estimate", "", "**" + findingCell(costHeadline(price)) + "**", "");
    if (price.lineItems) {
      if (price.status === "INCOMPLETE") lines.push("Unpriced inputs · " + price.missing.map(findingCell).join(", "), "");
      lines.push("| Component | Quantity and unit price | USD/month |", "| --- | --- | ---: |");
      for (const line of price.lineItems) {
        const detail = [lineCalculation(line), line.detail].filter(Boolean).join(" · ");
        lines.push("| " + findingCell(line.component) + " | " + findingCell(detail) + " | " + (line.monthlyUsd ?? "Unknown") + " |");
      }
      lines.push("", "Each line rounds to the nearest USD. " + price.assumptions.map(findingCell).join(" "), "");
      lines.push("Covered component · " + findingCell(availabilityText(price.availability)), "");
    }
    if (spec.project?.costSummary) lines.push("Legacy cost context · " + findingCell(spec.project.costSummary), "");
  }
  if (active && spec.markdownSections?.length) lines.push("## Repository inventory", "", "The following scan notes cover the original repository.", "");
  for (const sec of spec.markdownSections || []) {
    lines.push(`## ${sec.title}`);
    lines.push("");
    lines.push(sec.md);
    lines.push("");
  }

  lines.push(`## ${t.findingsTitle}`);
  lines.push("");
  const findings = spec.findings || [];
  const es = getLocale(spec) === "es";
  if (findings.length && (spec.project?.coverage || findings.length > 200)) {
    if (active) lines.push("Original severity is retained for traceability. Use the decisions and priorities above for the selected deployment.", "");
    const { critical, high, medium, low } = queryFindings(spec).summary;
    lines.push(es
      ? `**${findings.length} hallazgos** · críticos ${critical} · altos ${high} · medios ${medium} · bajos ${low}`
      : `**${findings.length} findings** · critical ${critical} · high ${high} · medium ${medium} · low ${low}`, "");
  }
  // A small set of repeated sites may fit in one table even when the
  // ungrouped list crosses the 200-finding summary threshold.
  const large = findings.length > 200;
  const rows = fullFindings ? [] : groupNativeFindings(findings);
  const native = rows.filter(row => row.sites);
  const byFile = native.length > 0 && (large || native.some(row => row.sites.length > 1));
  const detailed = byFile ? rows.filter(row => !row.sites).map(row => row.first) : findings;
  if (!findings.length) {
    const scope = spec.reviewScope?.sections?.findings;
    lines.push(scope?.status === "assessed" ? "_No findings in the reviewed scope._" :
      spec.reviewScope ? "_No findings assessment supplied._" : "_No findings emitted for this repository kind and rule set._");
  } else if (!fullFindings && large && (detailed.length || native.length > 200)) {
    lines.push(...groupedFindings(findings, es));
  } else if (detailed.length) {
    lines.push(`| ${t.findingsCols.join(" | ")} |`);
    lines.push(`| ${t.findingsCols.map(() => "---").join(" | ")} |`);
    for (const f of detailed) {
      let evCell = `\`${f.file}\``;
      if (f.evidence && typeof f.evidence === "object") {
        if (f.evidence.kind === "present" && f.evidence.file && f.evidence.line) {
          const column = f.category === "Native code" && f.evidence.column ? ":" + f.evidence.column : "";
          evCell = `\`${findingCell(f.evidence.file)}:${f.evidence.line}${column}\`${f.evidence.detail ? ` (${String(f.evidence.detail).replace(/\|/g, "\\|").slice(0, 80)})` : ""}`;
        } else if (f.evidence.kind === "absent" && f.evidence.scope) {
          const loc = f.file || f.evidence.file;
          evCell = (loc ? `\`${findingCell(loc)}\`` : "Project scope") + ` (absent · searched ${f.evidence.scope.fileCount} files)`;
        }
      }
      lines.push(`| ${f.id} | ${String(f.sev || "").toUpperCase()} | ${f.repo} | ${f.category} | ${f.title} | ${evCell} | ${findingCell(f.assessment?.check || f.fix)} |`);
    }
  }
  if (byFile) lines.push("", ...nativeSummary(native, es));
  lines.push("");

  const operations = findings.filter(f => f.operation).map(f => [f.id, f.operation]);
  for (const step of spec.selfHosted?.operations || []) operations.push([step.id, step]);
  if (operations.length) {
    lines.push("## Operational guidance", "", "Static checks compare supplied inputs with a versioned contract. Observations apply only to the recorded run.", "");
    for (const [id, step] of operations) {
      const detail = operationReview(step).summary;
      lines.push("- " + findingCell(id) + " · " + findingCell(detail).replace(/</g, "&lt;").replace(/>/g, "&gt;"));
    }
    lines.push("");
  }

  if (spec.changesSincePrevious && typeof spec.changesSincePrevious === "object") {
    lines.push(formatScanChangesMarkdown(spec.changesSincePrevious));
    lines.push("");
  }

  if (spec.scaling?.statelessMatrix?.length) {
    lines.push(`## ${t.scalingTitle}`);
    lines.push("");
    lines.push(`| ${t.scalingCols.join(" | ")} |`);
    lines.push(`| ${t.scalingCols.map(() => "---").join(" | ")} |`);
    for (const s of spec.scaling.statelessMatrix) {
      lines.push(`| ${s.component} | ${s.classification || s.statefulness} | ${s.stateHeld || "—"} | ${s.horizontalReady || "—"} | ${s.blocker || "—"} |`);
    }
    lines.push("");
  }

  if (spec.scaling?.stages?.length) {
    lines.push("## Scaling stages", "");
    for (const stage of spec.scaling.stages) lines.push("- " + [stage.stage, stage.target, stage.changes].filter(Boolean).map(findingCell).join(" · "));
    lines.push("");
  }
  const scaling = queryScaling(spec, { tier: tier || price.tier || cost.tier, env });
  if (scaling.estimates.length) {
    lines.push("## Assumptions and models", "");
    for (const item of scaling.estimates) lines.push("- " + findingCell(item.id) + " · " + findingCell(item.summary));
    lines.push("");
  }
  if (scaling.capacityTests.length) {
    lines.push("## Capacity tests", "");
    for (const plan of scaling.capacityTests) {
      lines.push("- **" + plan.status + "** · " + [plan.id, plan.name, plan.summary].map(findingCell).join(" · "));
    }
    lines.push("");
  }
  if (spec.multicloud?.providers?.length) {
    lines.push(`## ${t.multicloudTitle}`);
    lines.push("");
    lines.push(`| ${t.multicloudCols.join(" | ")} |`);
    lines.push(`| ${t.multicloudCols.map(() => "---").join(" | ")} |`);
    for (const p of spec.multicloud.providers) {
      const dbCol = p.database || p.datastore || p.postgres || "—";
      const qCol = p.queue || p.messaging || "—";
      lines.push(`| ${p.name} | ${p.compute || "—"} | ${p.scaleToZero || "—"} | ${dbCol} | ${qCol} | ${p.monthlyEst || "—"} |`);
    }
    lines.push("");
  }

  if (spec.iamAndNetwork?.serviceAccounts?.length) {
    lines.push(`## ${t.iamTitle}`);
    lines.push("");
    lines.push(`| ${t.iamCols.join(" | ")} |`);
    lines.push(`| ${t.iamCols.map(() => "---").join(" | ")} |`);
    for (const sa of spec.iamAndNetwork.serviceAccounts) {
      lines.push(`| \`${sa.name}\` | ${sa.workload} | ${(sa.roles || []).join("; ")} | ${(sa.secrets || []).join(", ")} | ${sa.mustNotHave} |`);
    }
    lines.push("");
  }

  if (spec.compliance?.contractualChecklist?.length) {
    lines.push(`## ${t.complianceTitle}`);
    lines.push("");
    for (const c of spec.compliance.contractualChecklist) {
      lines.push(`- **${c.item}:** ${c.why}`);
    }
    lines.push("");
  } else if (spec.compliance?.notApplicable) {
    lines.push(`## ${t.complianceTitle}`);
    lines.push("");
    lines.push(`> Not applicable: ${spec.compliance.notApplicable}`);
    lines.push("");
  }

  if (spec.selfHosted?.graduationTriggers?.length) {
    lines.push(`## ${t.selfHostedTitle}`);
    lines.push("");
    for (const g of spec.selfHosted.graduationTriggers) {
      lines.push(`- **${g.phase}** (${g.when}): ${g.action}`);
    }
    lines.push("");
  }

  const viewEntries = Object.entries(spec.views || {});
  if (viewEntries.length > 0) {
    lines.push(`## ${t.internalsTitle}`);
    lines.push("");
    for (const [viewId, view] of viewEntries) {
      lines.push(`### ${view.title || view.name || viewId} (\`${viewId}\`)`);
      lines.push("");
      const metaParts = [];
      if (view.parentEnv || view.parentNodeId) {
        metaParts.push(`Parent: \`${view.parentEnv || "—"}\` → \`${view.parentNodeId || "—"}\``);
      }
      metaParts.push(`Level: ${view.level || "L3"}`);
      if (view.subtitle) metaParts.push(view.subtitle);
      lines.push(`> ${metaParts.join(" · ")}`);
      lines.push("");
      lines.push(`| ${t.internalsCols.join(" | ")} |`);
      lines.push(`| ${t.internalsCols.map(() => "---").join(" | ")} |`);
      for (const n of view.nodes || []) {
        const kindLabel = n.external ? "External Boundary" : "Internal";
        const techRole = [n.sub, n.role].filter(Boolean).join(" — ") || n.tech || "—";
        const ev = Array.isArray(n.files) && n.files.length ? `\`${n.files[0]}\`` : "—";
        lines.push(`| ${n.label || n.id} (\`${n.id}\`) | ${kindLabel} | ${String(n.status || "ok").toUpperCase()} | ${techRole} | ${ev} |`);
      }
      lines.push("");
    }
  }

  const flowEntries = Object.keys(spec.flowSteps || {});
  if (flowEntries.length > 0) {
    lines.push(`## ${t.flowsTitle}`);
    lines.push("");
    for (const fk of flowEntries) {
      const wt = getFlowWalkthrough(spec, fk);
      if (!wt.found || !wt.steps.length) continue;
      lines.push(`### ${wt.title} (\`${fk}\`)`);
      lines.push("");
      if (wt.description) {
        lines.push(wt.description);
        lines.push("");
      }
      lines.push(`| ${t.flowsCols.join(" | ")} |`);
      lines.push(`| ${t.flowsCols.map(() => "---").join(" | ")} |`);
      for (const s of wt.steps) {
        lines.push(`| ${s.step} | \`${s.viewId}\` | ${s.viewLevel} | ${s.fromLabel} → ${s.toLabel} | ${s.label || "—"} | ${s.note || "—"} |`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

const MERMAID_RESERVED = new Set(["end", "subgraph", "graph", "flowchart", "class", "classdef", "style", "click", "linkstyle", "direction"]);

function mermaidSafeId(raw, prefix = "n") {
  const cleaned = String(raw || "node").replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+/, "");
  const base = cleaned || `${prefix}_node`;
  if (/^[0-9]/.test(base) || MERMAID_RESERVED.has(base.toLowerCase())) {
    return `${prefix}_${base}`;
  }
  return base;
}

function mermaidEscapeText(s) {
  return String(s ?? "")
    .replace(/#/g, "#35;")
    .replace(/"/g, "#quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r?\n/g, " ")
    .trim();
}

function renderSingleMermaidView(spec, viewKey, viewObj, opts = {}) {
  const dirRaw = String(opts.direction || "LR").toUpperCase();
  const direction = ["LR", "RL", "TD", "TB", "BT"].includes(dirRaw) ? dirRaw : "LR";
  const project = spec?.project?.name || "Project";
  const title = viewObj.title || viewObj.name || viewKey;
  const level = viewObj.level || (spec?.views?.[viewKey] ? "L3" : "L2");
  const nodes = Array.isArray(viewObj.nodes) ? viewObj.nodes : [];
  const edges = Array.isArray(viewObj.edges) ? viewObj.edges : [];
  const zones = Array.isArray(viewObj.zones) ? viewObj.zones : [];

  // Optional numbered flow overlay for the selected flow key
  const flowStepsByEdge = new Map();
  if (opts.flow && spec?.flowSteps?.[opts.flow]) {
    const wt = getFlowWalkthrough(spec, opts.flow);
    for (const s of wt.steps || []) {
      if (s.viewId === viewKey) {
        const ek = `${s.from}->${s.to}`;
        if (!flowStepsByEdge.has(ek)) flowStepsByEdge.set(ek, []);
        flowStepsByEdge.get(ek).push(s.step);
      }
    }
  }

  const extCount = nodes.filter((n) => n.external).length;
  const summaryParts = [`${nodes.length} nodes`, `${edges.length} edges`];
  if (zones.length) summaryParts.push(`${zones.length} zones`);
  if (extCount) summaryParts.push(`${extCount} external`);

  const lines = [
    `%% ${mermaidEscapeText(project)} — ${mermaidEscapeText(title)} (${viewKey}, ${level} · ${summaryParts.join(" · ")})`,
    `flowchart ${direction}`,
  ];

  // Assign each node to a zone if its center lies inside a zone box or matches zone id
  const idMap = new Map();
  for (const n of nodes) idMap.set(n.id, mermaidSafeId(n.id, "n"));

  const formatNodeDecl = (n) => {
    const mid = idMap.get(n.id);
    const parts = [mermaidEscapeText(n.label || n.id)];
    const meta = [];
    if (n.sub) meta.push(mermaidEscapeText(n.sub));
    if (n.badge && !n.external) meta.push(mermaidEscapeText(n.badge));
    if (n.external) meta.push("EXT");
    else if (n.status && n.status !== "ok") meta.push(String(n.status).toUpperCase());
    if (n.childViewId && spec?.views?.[n.childViewId]) meta.push(`internals:${n.childViewId}`);
    if (meta.length) parts.push(meta.join(" · "));
    return `${mid}["${parts.join("<br/>")}"]`;
  };

  const assigned = new Set();
  const zoneBuckets = zones.map((z, idx) => ({
    id: mermaidSafeId(z.id || `zone_${idx}`, "z"),
    label: mermaidEscapeText(z.label || z.title || z.id || `Zone ${idx + 1}`),
    rect: z,
    nodes: [],
  }));

  for (const n of nodes) {
    let bucket = null;
    if (n.zone) {
      bucket = zoneBuckets.find((zb) => zb.rect.id === n.zone || zb.label.toLowerCase() === String(n.zone).toLowerCase());
    }
    if (!bucket && Number.isFinite(n.x) && Number.isFinite(n.y)) {
      const cx = n.x + (Number(n.w) || 196) / 2;
      const cy = n.y + (Number(n.h) || 84) / 2;
      let bestArea = Number.POSITIVE_INFINITY;
      for (const zb of zoneBuckets) {
        if (!Number.isFinite(zb.rect.x) || !Number.isFinite(zb.rect.y)) continue;
        const w = Number(zb.rect.w) || 0;
        const h = Number(zb.rect.h) || 0;
        if (cx >= zb.rect.x && cx <= zb.rect.x + w && cy >= zb.rect.y && cy <= zb.rect.y + h) {
          const area = w * h;
          if (area < bestArea) {
            bestArea = area;
            bucket = zb;
          }
        }
      }
    }
    if (bucket) {
      bucket.nodes.push(n);
      assigned.add(n.id);
    }
  }

  for (const zb of zoneBuckets) {
    if (!zb.nodes.length) continue;
    lines.push(`  subgraph ${zb.id}["${zb.label}"]`);
    for (const n of zb.nodes) {
      lines.push(`    ${formatNodeDecl(n)}`);
    }
    lines.push("  end");
  }

  for (const n of nodes) {
    if (!assigned.has(n.id)) {
      lines.push(`  ${formatNodeDecl(n)}`);
    }
  }

  if (edges.length) lines.push("");
  for (const e of edges) {
    const fromId = idMap.get(e.from);
    const toId = idMap.get(e.to);
    if (!fromId || !toId) continue;
    const arrow = e.dashed ? "-.->" : "-->";
    const stepNums = flowStepsByEdge.get(`${e.from}->${e.to}`);
    const stepPrefix = stepNums?.length ? `(${stepNums.join(",")}) ` : "";
    const rawLbl = mermaidEscapeText(e.label || "");
    const fullLbl = `${stepPrefix}${rawLbl}`.trim();
    if (fullLbl) {
      lines.push(`  ${fromId} ${arrow}|"${fullLbl}"| ${toId}`);
    } else {
      lines.push(`  ${fromId} ${arrow} ${toId}`);
    }
  }

  const byClass = { ok: [], warn: [], critical: [], ext: [] };
  for (const n of nodes) {
    const mid = idMap.get(n.id);
    if (n.external) byClass.ext.push(mid);
    else if (n.status === "critical") byClass.critical.push(mid);
    else if (n.status === "warn") byClass.warn.push(mid);
    else byClass.ok.push(mid);
  }

  const hasStyled = Object.values(byClass).some((arr) => arr.length > 0);
  if (hasStyled) {
    lines.push("");
    lines.push("  classDef ok fill:#141418,stroke:#2ea043,color:#f4f4f5");
    lines.push("  classDef warn fill:#1c1912,stroke:#d29922,color:#f4f4f5");
    lines.push("  classDef critical fill:#201315,stroke:#e5534b,color:#f4f4f5");
    lines.push("  classDef ext fill:#0c0c0f,stroke:#636372,stroke-dasharray: 4 3,color:#cbd5e1");
    for (const [cls, ids] of Object.entries(byClass)) {
      if (ids.length) lines.push(`  class ${ids.join(",")} ${cls}`);
    }
  }

  return lines.join("\n");
}

/**
 * Exports any L2 environment, L3/L4 child view, or the full spec topology as valid Mermaid
 * flowchart syntax so agents, models, and docs can read the architecture directly without HTML inference.
 */
export function exportMermaid(spec, opts = {}) {
  const envs = spec?.environments || {};
  const views = spec?.views || {};
  const fence = "```";

  if (opts.all) {
    const blocks = [];
    for (const [ek, envObj] of Object.entries(envs)) {
      const mmd = renderSingleMermaidView(spec, ek, envObj, opts);
      blocks.push(`### ${envObj.name || ek} (\`${ek}\`, ${envObj.level || "L2"})\n\n${fence}mermaid\n${mmd}\n${fence}`);
    }
    for (const [vk, viewObj] of Object.entries(views)) {
      const mmd = renderSingleMermaidView(spec, vk, viewObj, opts);
      blocks.push(`### ${viewObj.title || viewObj.name || vk} (\`${vk}\`, ${viewObj.level || "L3"})\n\n${fence}mermaid\n${mmd}\n${fence}`);
    }
    return blocks.join("\n\n") + "\n";
  }

  const key = opts.view || opts.env || spec?.defaultEnv || Object.keys(envs)[0];
  const target = getView(spec, key);
  if (!target) {
    const available = [...Object.keys(envs), ...Object.keys(views)];
    throw new Error(`Unknown environment or view "${key}". Available: ${available.join(", ") || "(none)"}`);
  }
  const mmd = renderSingleMermaidView(spec, key, target, opts);
  return opts.fenced ? `${fence}mermaid\n${mmd}\n${fence}\n` : mmd + "\n";
}

// Multiple object files or conditions can connect the same build directories.
export function graphEdgeKey(edge) {
  if (edge.target && edge.kind && edge.file) {
    return JSON.stringify([edge.from, edge.to, edge.kind, edge.variable, edge.target, edge.file.replace(/:\d+$/, "")]);
  }
  return `${edge.from}->${edge.to}`;
}

export function stableFindingKey(f) {
  const nids = Array.isArray(f?.nodeIds) ? [...f.nodeIds].sort().join(",") : "";
  const site = f?.category === "Native code" ? `::${f.file}:${f.evidence?.column ?? ""}` : "";
  const scope = f?.subject?.entry ? "::" + f.subject.entry : "";
  return `${String(f?.category || "").toLowerCase()}::${String(f?.title || "").toLowerCase()}::${nids}${site}${scope}`;
}

/**
 * Deterministically diffs two scanned infra-spec snapshots of the same repository over time.
 * Same inputs always produce byte-identical JSON output (stable sorting on every array).
 */
export function diffSpecs(previousSpec, currentSpec) {
  if (!previousSpec || typeof previousSpec !== "object") {
    throw new Error("Missing previousSpec for diffSpecs.");
  }
  if (!currentSpec || typeof currentSpec !== "object") {
    throw new Error("Missing currentSpec for diffSpecs.");
  }

  const prevEnvs = previousSpec.environments || {};
  const currEnvs = currentSpec.environments || {};
  const envKeys = [...new Set([...Object.keys(prevEnvs), ...Object.keys(currEnvs)])].sort();

  const addedNodes = [];
  const removedNodes = [];
  const changedNodes = [];
  const addedEdges = [];
  const removedEdges = [];
  const changedEdges = [];

  const NODE_FIELDS = ["label", "sub", "status", "badge", "manifest", "location", "role", "tech", "childViewId"];

  for (const ek of envKeys) {
    const pNodes = Array.isArray(prevEnvs[ek]?.nodes) ? prevEnvs[ek].nodes : [];
    const cNodes = Array.isArray(currEnvs[ek]?.nodes) ? currEnvs[ek].nodes : [];
    const pMap = new Map(pNodes.map((n) => [n.id, n]));
    const cMap = new Map(cNodes.map((n) => [n.id, n]));

    for (const id of [...cMap.keys()].sort()) {
      const cn = cMap.get(id);
      if (!pMap.has(id)) {
        addedNodes.push({ env: ek, id: cn.id, label: cn.label || cn.id, status: cn.status || "ok", sub: cn.sub || "", manifest: cn.manifest || null });
      } else {
        const pn = pMap.get(id);
        const changes = [];
        for (const field of NODE_FIELDS) {
          const fromVal = pn[field] ?? null;
          const toVal = cn[field] ?? null;
          if (fromVal !== toVal) changes.push({ field, from: fromVal, to: toVal });
        }
        if (changes.length > 0) {
          changedNodes.push({ env: ek, id: cn.id, label: cn.label || cn.id, changes });
        }
      }
    }
    for (const id of [...pMap.keys()].sort()) {
      if (!cMap.has(id)) {
        const pn = pMap.get(id);
        removedNodes.push({ env: ek, id: pn.id, label: pn.label || pn.id, status: pn.status || "ok", sub: pn.sub || "" });
      }
    }

    const pEdges = Array.isArray(prevEnvs[ek]?.edges) ? prevEnvs[ek].edges : [];
    const cEdges = Array.isArray(currEnvs[ek]?.edges) ? currEnvs[ek].edges : [];
    const pEdgeMap = new Map(pEdges.map((e) => [graphEdgeKey(e), e]));
    const cEdgeMap = new Map(cEdges.map((e) => [graphEdgeKey(e), e]));

    for (const k of [...cEdgeMap.keys()].sort()) {
      const ce = cEdgeMap.get(k);
      if (!pEdgeMap.has(k)) {
        addedEdges.push({ env: ek, from: ce.from, to: ce.to, label: ce.label || "" });
      } else {
        const pe = pEdgeMap.get(k);
        if ((pe.label || "") !== (ce.label || "") || Boolean(pe.dashed) !== Boolean(ce.dashed)) {
          changedEdges.push({ env: ek, from: ce.from, to: ce.to, labelFrom: pe.label || "", labelTo: ce.label || "" });
        }
      }
    }
    for (const k of [...pEdgeMap.keys()].sort()) {
      if (!cEdgeMap.has(k)) {
        const pe = pEdgeMap.get(k);
        removedEdges.push({ env: ek, from: pe.from, to: pe.to, label: pe.label || "" });
      }
    }
  }

  const pFindings = Array.isArray(previousSpec.findings) ? previousSpec.findings : [];
  const cFindings = Array.isArray(currentSpec.findings) ? currentSpec.findings : [];
  const pFMap = new Map(pFindings.map((f) => [stableFindingKey(f), f]));
  const cFMap = new Map(cFindings.map((f) => [stableFindingKey(f), f]));

  const newFindings = [];
  const resolvedFindings = [];
  const changedFindings = [];

  for (const fk of [...cFMap.keys()].sort()) {
    const cf = cFMap.get(fk);
    if (!pFMap.has(fk)) {
      newFindings.push({ id: cf.id, sev: cf.sev, category: cf.category, title: cf.title, file: cf.file, nodeIds: [...(cf.nodeIds || [])].sort() });
    } else {
      const pf = pFMap.get(fk);
      if (pf.sev !== cf.sev || pf.file !== cf.file || pf.fix !== cf.fix) {
        changedFindings.push({
          id: cf.id,
          title: cf.title,
          sevFrom: pf.sev,
          sevTo: cf.sev,
          fileFrom: pf.file,
          fileTo: cf.file,
        });
      }
    }
  }
  for (const fk of [...pFMap.keys()].sort()) {
    if (!cFMap.has(fk)) {
      const pf = pFMap.get(fk);
      resolvedFindings.push({ id: pf.id, sev: pf.sev, category: pf.category, title: pf.title, file: pf.file, nodeIds: [...(pf.nodeIds || [])].sort() });
    }
  }

  const prevKind = previousSpec.project?.kind || null;
  const currKind = currentSpec.project?.kind || null;
  const kindChanged = prevKind !== currKind ? { from: prevKind, to: currKind } : null;

  const totalChanges =
    addedNodes.length +
    removedNodes.length +
    changedNodes.length +
    addedEdges.length +
    removedEdges.length +
    changedEdges.length +
    newFindings.length +
    resolvedFindings.length +
    changedFindings.length +
    (kindChanged ? 1 : 0);

  return {
    exportKind: "infra-scan-diff",
    schemaVersion: "2.3.0",
    project: currentSpec.project?.name || previousSpec.project?.name || "Project",
    projectId: currentSpec.project?.id || previousSpec.project?.id || "project",
    previousMeta: {
      scannedAt: previousSpec.scanMeta?.scannedAt || null,
      commitSha: previousSpec.scanMeta?.commitSha || null,
      kind: prevKind,
    },
    currentMeta: {
      scannedAt: currentSpec.scanMeta?.scannedAt || null,
      commitSha: currentSpec.scanMeta?.commitSha || null,
      kind: currKind,
    },
    kindChanged,
    summary: {
      hasChanges: totalChanges > 0,
      totalChanges,
      addedNodes: addedNodes.length,
      removedNodes: removedNodes.length,
      changedNodes: changedNodes.length,
      addedEdges: addedEdges.length,
      removedEdges: removedEdges.length,
      changedEdges: changedEdges.length,
      newFindings: newFindings.length,
      resolvedFindings: resolvedFindings.length,
      changedFindings: changedFindings.length,
    },
    addedNodes,
    removedNodes,
    changedNodes,
    addedEdges,
    removedEdges,
    changedEdges,
    newFindings,
    resolvedFindings,
    changedFindings,
  };
}

export function formatScanChangesMarkdown(delta) {
  const s = delta?.summary || {};
  const lines = ["## Changes Since Previous Scan", ""];
  const prevSha = delta?.previousMeta?.commitSha ? `\`${String(delta.previousMeta.commitSha).slice(0, 7)}\`` : "previous";
  const currSha = delta?.currentMeta?.commitSha ? `\`${String(delta.currentMeta.commitSha).slice(0, 7)}\`` : "current";
  if (!s.hasChanges) {
    lines.push(`No graph or finding changes detected between ${prevSha} and ${currSha}.`);
    return lines.join("\n");
  }
  lines.push(`Delta (${prevSha} → ${currSha}): **+${s.addedNodes || 0} / −${s.removedNodes || 0} / Δ${s.changedNodes || 0} nodes**, **+${s.addedEdges || 0} / −${s.removedEdges || 0} / Δ${s.changedEdges || 0} edges**, **+${s.newFindings || 0} new / −${s.resolvedFindings || 0} resolved findings**.`);
  lines.push("");
  if (delta.kindChanged) {
    lines.push(`- **Repository Kind:** \`${delta.kindChanged.from || "unknown"}\` → \`${delta.kindChanged.to || "unknown"}\``);
  }
  for (const n of delta.addedNodes || []) lines.push(`- **+ Node:** \`${n.id}\` (${n.label}${n.sub ? ` — ${n.sub}` : ""})`);
  for (const n of delta.removedNodes || []) lines.push(`- **− Node:** \`${n.id}\` (${n.label})`);
  for (const n of delta.changedNodes || []) {
    const ch = (n.changes || []).map((c) => `${c.field}: ${c.from ?? "—"} → ${c.to ?? "—"}`).join("; ");
    lines.push(`- **Δ Node:** \`${n.id}\` (${n.label}) — ${ch}`);
  }
  for (const f of delta.newFindings || []) lines.push(`- **+ Finding [${String(f.sev || "").toUpperCase()}]:** ${f.title} (\`${f.file || "Project scope"}\`)`);
  for (const f of delta.resolvedFindings || []) lines.push(`- **− Resolved Finding [${String(f.sev || "").toUpperCase()}]:** ${f.title}`);
  return lines.join("\n");
}
