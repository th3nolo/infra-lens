#!/usr/bin/env node
/**
 * Zero-dependency GitHub Action & CLI runner for infra-lens PR Architecture Diff.
 * Supports:
 *   1. Two-file PR diff (`--base-spec` vs `--head-spec`) across matching envs, L3 views,
 *      capacity utilization, monthly cost scenarios, and risk findings.
 *   2. Single-spec environment-to-environment diff (`--head-spec` + `--from-env` -> `--to-env`).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  diffEnvironments,
  estimateCost,
  graphEdgeKey,
  normalizeCapacityModel,
  simulateCapacity,
  stableFindingKey,
} from "../../../infra-lens/src/core.mjs";

const COMMENT_MARKER = "<!-- infra-lens-pr-diff -->";

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const raw = token.slice(2);
    const eqIdx = raw.indexOf("=");
    if (eqIdx !== -1) {
      flags[raw.slice(0, eqIdx)] = raw.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        flags[raw] = "true";
      } else {
        flags[raw] = next;
        i++;
      }
    }
  }
  return flags;
}

function parseBool(val, fallback = false) {
  if (val === undefined || val === null || val === "") return fallback;
  if (typeof val === "boolean") return val;
  const s = String(val).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(s)) return true;
  if (["false", "0", "no", "off"].includes(s)) return false;
  return fallback;
}

function readJson(filePath, label) {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new Error(`${label} not found at ${abs}`);
  }
  return JSON.parse(readFileSync(abs, "utf8"));
}

function escapeCell(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function fmtUsd(amount) {
  const n = Number(amount ?? 0);
  const abs = Math.abs(Math.round(n)).toLocaleString("en-US");
  return n < 0 ? `-$${abs}` : `$${abs}`;
}

function fmtUsdDelta(baseUsd, headUsd) {
  const diff = Math.round(Number(headUsd ?? 0) - Number(baseUsd ?? 0));
  if (diff === 0) return "$0 (0%)";
  const sign = diff > 0 ? "+" : "-";
  const pct = baseUsd > 0 ? ` (${diff > 0 ? "+" : ""}${Math.round((diff / baseUsd) * 100)}%)` : "";
  return `${sign}$${Math.abs(diff).toLocaleString("en-US")}${pct}`;
}

function statusBadge(status) {
  if (status === "OVERFLOW") return "**OVERFLOW**";
  if (status === "TIGHT") return "**TIGHT**";
  return "SAFE";
}

function statusIcon(status) {
  if (status === "OVERFLOW") return "🔴";
  if (status === "TIGHT") return "🟡";
  return "🟢";
}

function sevIcon(sev) {
  if (sev === "critical") return "🔴";
  if (sev === "high") return "🟠";
  if (sev === "medium") return "🟡";
  return "🔵";
}

function computeGraphDelta(viewA, viewB) {
  const mapA = new Map((viewA?.nodes || []).map((n) => [n.id, n]));
  const mapB = new Map((viewB?.nodes || []).map((n) => [n.id, n]));

  const addedNodes = [];
  const removedNodes = [];
  const changedNodes = [];

  for (const [id, nB] of mapB) {
    if (!mapA.has(id)) {
      addedNodes.push({ id, label: nB.label || id, status: nB.status || "ok", sub: nB.sub || "" });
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
          label: nB.label || id,
          statusFrom: nA.status || "ok",
          statusTo: nB.status || "ok",
          changes,
        });
      }
    }
  }
  for (const [id, nA] of mapA) {
    if (!mapB.has(id)) {
      removedNodes.push({ id, label: nA.label || id, status: nA.status || "ok", sub: nA.sub || "" });
    }
  }

  const eMapA = new Map((viewA?.edges || []).map((e) => [graphEdgeKey(e), e]));
  const eMapB = new Map((viewB?.edges || []).map((e) => [graphEdgeKey(e), e]));
  const addedEdges = [];
  const removedEdges = [];
  const changedEdges = [];

  for (const [k, eB] of eMapB) {
    if (!eMapA.has(k)) {
      addedEdges.push({ from: eB.from, to: eB.to, label: eB.label || "", tone: eB.tone || "default" });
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
      removedEdges.push({ from: eA.from, to: eA.to, label: eA.label || "", tone: eA.tone || "default" });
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

function getCapacityProfiles(spec) {
  const cm = normalizeCapacityModel(spec);
  const currentRes = simulateCapacity(spec, cm.current || {});
  const recParams = cm.recommended || cm.current || {};
  const recommendedRes = simulateCapacity(spec, recParams);
  const sameProfile = JSON.stringify(cm.current || {}) === JSON.stringify(recParams);
  return { cm, currentRes, recommendedRes, sameProfile };
}

function resolveEnvProfile(spec, envKey, isTarget) {
  const { currentRes, recommendedRes, sameProfile } = getCapacityProfiles(spec);
  if (sameProfile) return { profileName: "default", result: currentRes };
  const lower = String(envKey || "").toLowerCase();
  if (/rec|prod|target|cloud|ha/.test(lower)) {
    return { profileName: "recommended", result: recommendedRes };
  }
  if (/cur|stag|vps|legacy|dev|local/.test(lower)) {
    return { profileName: "current", result: currentRes };
  }
  return isTarget
    ? { profileName: "recommended", result: recommendedRes }
    : { profileName: "current", result: currentRes };
}

function resolveEnvCost(spec, envKey, isTarget) {
  const scenarios = spec?.costModel?.scenarios || [];
  if (scenarios.length >= 2) {
    const lower = String(envKey || "").toLowerCase();
    const matchByKey = scenarios.find((s) => lower && String(s.id || "").toLowerCase().includes(lower));
    if (matchByKey) return { label: matchByKey.label || matchByKey.id, cost: estimateCost(spec, { scenario: matchByKey.id }) };
    const picked = isTarget ? scenarios[1] : scenarios[0];
    return { label: picked.label || picked.id, cost: estimateCost(spec, { scenario: picked.id }) };
  }
  const { cm } = getCapacityProfiles(spec);
  const tier = isTarget ? (cm.recommended?.tier || cm.current?.tier) : (cm.current?.tier || cm.recommended?.tier);
  const cost = estimateCost(spec, tier ? { tier } : {});
  return { label: cost.tierLabel || (isTarget ? "Target" : "Baseline"), cost };
}

function runSingleSpecEnvDiff(spec, fromEnvArg, toEnvArg) {
  const envKeys = Object.keys(spec.environments || {});
  if (envKeys.length === 0) {
    throw new Error("Spec contains no environments to diff.");
  }
  const fromEnv = fromEnvArg || envKeys[0];
  const toEnv = toEnvArg || envKeys[envKeys.length - 1];
  const envDiff = diffEnvironments(spec, fromEnv, toEnv);

  const fromCap = resolveEnvProfile(spec, fromEnv, false);
  const toCap = resolveEnvProfile(spec, toEnv, true);

  const fromCost = resolveEnvCost(spec, fromEnv, false);
  const toCost = resolveEnvCost(spec, toEnv, true);

  const allScenarios = (spec?.costModel?.scenarios || []).map((s) => ({
    id: s.id,
    label: s.label || s.id,
    cost: estimateCost(spec, { scenario: s.id }),
  }));

  const findings = envDiff.affectedFindings || [];
  const criticalFindings = findings.filter((f) => f.sev === "critical");
  const highFindings = findings.filter((f) => f.sev === "high");

  const hasOverflow = toCap.result.status === "OVERFLOW";
  const newCriticalCount = criticalFindings.length;

  const l3Rows = Object.entries(envDiff.internalDiffs || {}).map(([nodeId, d]) => ({
    scope: `${nodeId} (${d.fromViewId || "∅"} → ${d.toViewId || "∅"})`,
    addedNodes: d.summary.addedNodes,
    removedNodes: d.summary.removedNodes,
    changedNodes: d.summary.changedNodes,
    addedEdges: d.summary.addedEdges,
    removedEdges: d.summary.removedEdges,
    changedEdges: d.summary.changedEdges,
    totalChanges: d.summary.totalChanges,
  }));

  const lines = [
    COMMENT_MARKER,
    `## infra-lens Architecture Diff — ${escapeCell(spec.project?.name || "Project")}`,
    "",
    `**Mode:** Single-Spec Environment Diff (\`${fromEnv}\` → \`${toEnv}\`)`,
    `**Environments:** ${escapeCell(envDiff.fromEnv.name)} → ${escapeCell(envDiff.toEnv.name)}`,
    "",
    "### 1. Topology Delta",
    "",
    `| Scope | Nodes | Edges | Total Changes |`,
    `| :--- | :--- | :--- | :---: |`,
    `| **L2 \`${fromEnv}\` → \`${toEnv}\`** | \`+${envDiff.summary.addedNodes}\` added · \`-${envDiff.summary.removedNodes}\` removed · \`Δ${envDiff.summary.changedNodes}\` modified | \`+${envDiff.summary.addedEdges}\` · \`-${envDiff.summary.removedEdges}\` · \`Δ${envDiff.summary.changedEdges}\` | **${envDiff.summary.addedNodes + envDiff.summary.removedNodes + envDiff.summary.changedNodes + envDiff.summary.addedEdges + envDiff.summary.removedEdges + envDiff.summary.changedEdges}** |`,
  ];

  for (const row of l3Rows) {
    lines.push(
      `| L3 Internals \`${escapeCell(row.scope)}\` | \`+${row.addedNodes}\` · \`-${row.removedNodes}\` · \`Δ${row.changedNodes}\` | \`+${row.addedEdges}\` · \`-${row.removedEdges}\` · \`Δ${row.changedEdges}\` | ${row.totalChanges} |`,
    );
  }

  if (envDiff.addedNodes.length || envDiff.removedNodes.length || envDiff.changedNodes.length) {
    lines.push("", "<details>", "<summary>View node &amp; edge changes</summary>", "");
    for (const n of envDiff.addedNodes) {
      lines.push(`- **+ Added node** \`${n.id}\` (${escapeCell(n.label)}${n.sub ? ` — ${escapeCell(n.sub)}` : ""})`);
    }
    for (const n of envDiff.removedNodes) {
      lines.push(`- **- Removed node** \`${n.id}\` (${escapeCell(n.label)})`);
    }
    for (const n of envDiff.changedNodes) {
      const fields = (n.changes || []).map((c) => `\`${c.field}\``).join(", ");
      lines.push(`- **Δ Modified node** \`${n.id}\` (${escapeCell(n.label)}): ${fields}`);
    }
    for (const e of envDiff.addedEdges) {
      lines.push(`- **+ Added edge** \`${e.from} -> ${e.to}\`${e.label ? ` (${escapeCell(e.label)})` : ""}`);
    }
    for (const e of envDiff.removedEdges) {
      lines.push(`- **- Removed edge** \`${e.from} -> ${e.to}\`${e.label ? ` (${escapeCell(e.label)})` : ""}`);
    }
    lines.push("", "</details>");
  }

  const hasCapacity = toCap.result.status !== "NOT_ASSESSED";
  const hasCost = [fromCost, toCost].every(s => Number.isFinite(s.cost.totalMonthlyUsd));
  if (!hasCapacity) lines.push("", "Capacity not assessed. No capacity model was supplied.");
  else lines.push(
    "",
    "### 2. Rolling-Deploy Capacity Utilization Check",
    "",
    `| Profile | Tier | Peak / Limit | Utilization | Status |`,
    `| :--- | :--- | :---: | :---: | :--- |`,
    `| Baseline (\`${fromEnv}\` · ${fromCap.profileName}) | ${escapeCell(fromCap.result.tierLabel)} | ${fromCap.result.totalPeak} / ${fromCap.result.maxCapacity} ${escapeCell(fromCap.result.unit)} | ${fromCap.result.utilizationPct}% | ${statusIcon(fromCap.result.status)} ${statusBadge(fromCap.result.status)} |`,
    `| Target (\`${toEnv}\` · ${toCap.profileName}) | ${escapeCell(toCap.result.tierLabel)} | ${toCap.result.totalPeak} / ${toCap.result.maxCapacity} ${escapeCell(toCap.result.unit)} | ${toCap.result.utilizationPct}% | ${statusIcon(toCap.result.status)} ${statusBadge(toCap.result.status)} |`,
    "",
    `> ${statusIcon(toCap.result.status)} **Target Verdict:** ${escapeCell(toCap.result.verdict)}`,
  );

  if (!hasCost) lines.push("", "Cost not assessed. Comparison requires two complete cost estimates.");
  else lines.push(
    "",
    "### 3. Monthly Cost Delta",
    "",
    `| Comparison | Baseline | Target | Delta |`,
    `| :--- | ---: | ---: | ---: |`,
    `| **${escapeCell(fromCost.label)} → ${escapeCell(toCost.label)}** | ${fmtUsd(fromCost.cost.totalMonthlyUsd)}/mo | ${fmtUsd(toCost.cost.totalMonthlyUsd)}/mo | **${fmtUsdDelta(fromCost.cost.totalMonthlyUsd, toCost.cost.totalMonthlyUsd)}/mo** |`,
  );

  if (allScenarios.length > 0) {
    lines.push(
      "",
      `All scenarios: ${allScenarios.map((s) => `**${escapeCell(s.label)}** ${s.cost.totalMonthlyUsd == null ? "incomplete" : fmtUsd(s.cost.totalMonthlyUsd) + "/mo"}`).join(" · ")}`,
    );
  }

  lines.push(
    "",
    "### 4. Risk Findings Impacted by Migration",
    "",
    `Total linked findings: **${findings.length}** (🔴 ${criticalFindings.length} critical · 🟠 ${highFindings.length} high · 🟡 ${findings.filter((f) => f.sev === "medium").length} medium · 🔵 ${findings.filter((f) => f.sev === "low").length} low)`,
  );

  const notable = findings.filter((f) => f.sev === "critical" || f.sev === "high");
  if (notable.length > 0) {
    lines.push("", "| ID | Sev | Finding | Evidence |", "| :--- | :--- | :--- | :--- |");
    for (const f of notable) {
      lines.push(`| \`${escapeCell(f.id)}\` | ${sevIcon(f.sev)} ${f.sev.toUpperCase()} | ${escapeCell(f.title)} | \`${escapeCell(f.file || "—")}\` |`);
    }
  } else {
    lines.push("", "_No critical or high findings linked to changed components._");
  }

  lines.push(
    "",
    "---",
    "_Generated by [infra-lens](https://github.com/th3nolo/infra-lens) · [Try Live Studio](https://th3nolo.github.io/infra-lens/)_",
  );

  return {
    markdown: lines.join("\n") + "\n",
    hasOverflow,
    newCriticalCount,
    summaryText: `Env diff (${fromEnv} -> ${toEnv}): +${envDiff.summary.addedNodes}/-${envDiff.summary.removedNodes}/Δ${envDiff.summary.changedNodes} nodes, capacity=${hasCapacity ? `${toCap.result.status} (${toCap.result.utilizationPct}%)` : "n/a"}, cost=${hasCost ? `${fmtUsd(fromCost.cost.totalMonthlyUsd)} -> ${fmtUsd(toCost.cost.totalMonthlyUsd)}/mo` : "n/a"}, linked critical findings=${newCriticalCount}`,
  };
}

function runTwoSpecDiff(baseSpec, headSpec, basePath, headPath) {
  const envKeys = [...new Set([...Object.keys(baseSpec.environments || {}), ...Object.keys(headSpec.environments || {})])];
  const envDeltas = envKeys.map((key) => {
    const baseEnv = baseSpec.environments?.[key];
    const headEnv = headSpec.environments?.[key];
    const delta = computeGraphDelta(baseEnv || { nodes: [], edges: [] }, headEnv || { nodes: [], edges: [] });
    const tag = !baseEnv ? "added env" : !headEnv ? "removed env" : "modified";
    return { key, tag, baseEnv, headEnv, delta };
  });

  const viewKeys = [...new Set([...Object.keys(baseSpec.views || {}), ...Object.keys(headSpec.views || {})])];
  const viewDeltas = viewKeys
    .map((key) => {
      const baseView = baseSpec.views?.[key];
      const headView = headSpec.views?.[key];
      const delta = computeGraphDelta(baseView || { nodes: [], edges: [] }, headView || { nodes: [], edges: [] });
      return { key, delta };
    })
    .filter((v) => v.delta.summary.totalChanges > 0);

  const totals = envDeltas.reduce(
    (acc, e) => {
      acc.addedNodes += e.delta.summary.addedNodes;
      acc.removedNodes += e.delta.summary.removedNodes;
      acc.changedNodes += e.delta.summary.changedNodes;
      acc.addedEdges += e.delta.summary.addedEdges;
      acc.removedEdges += e.delta.summary.removedEdges;
      acc.changedEdges += e.delta.summary.changedEdges;
      acc.totalChanges += e.delta.summary.totalChanges;
      return acc;
    },
    { addedNodes: 0, removedNodes: 0, changedNodes: 0, addedEdges: 0, removedEdges: 0, changedEdges: 0, totalChanges: 0 },
  );

  // Capacity comparison across profiles
  const baseCap = getCapacityProfiles(baseSpec);
  const headCap = getCapacityProfiles(headSpec);
  const capRows = [];
  if (!headCap.sameProfile || !baseCap.sameProfile) {
    capRows.push({ name: "current", base: baseCap.currentRes, head: headCap.currentRes });
    capRows.push({ name: "recommended", base: baseCap.recommendedRes, head: headCap.recommendedRes });
  } else {
    capRows.push({ name: "default", base: baseCap.currentRes, head: headCap.currentRes });
  }

  // Flag overflow if target/recommended profile overflows OR if current profile regressed into OVERFLOW
  const hasOverflow =
    headCap.recommendedRes.status === "OVERFLOW" ||
    (baseCap.currentRes.status !== "OVERFLOW" && headCap.currentRes.status === "OVERFLOW");

  // Cost comparison across scenarios
  const baseScenarios = baseSpec?.costModel?.scenarios || [];
  const headScenarios = headSpec?.costModel?.scenarios || [];
  const scenarioIds = [...new Set([...baseScenarios.map((s) => s.id), ...headScenarios.map((s) => s.id)])];
  const costRows = [];
  if (scenarioIds.length > 0) {
    for (const id of scenarioIds) {
      const bPreset = baseScenarios.find((s) => s.id === id);
      const hPreset = headScenarios.find((s) => s.id === id);
      const bCost = bPreset ? estimateCost(baseSpec, { scenario: id }) : null;
      const hCost = hPreset ? estimateCost(headSpec, { scenario: id }) : null;
      costRows.push({
        label: hPreset?.label || bPreset?.label || id,
        baseUsd: bCost ? bCost.totalMonthlyUsd : null,
        headUsd: hCost ? hCost.totalMonthlyUsd : null,
      });
    }
  } else {
    const bCost = estimateCost(baseSpec);
    const hCost = estimateCost(headSpec);
    costRows.push({
      label: hCost.tierLabel || "Default",
      baseUsd: bCost.totalMonthlyUsd ?? null,
      headUsd: hCost.totalMonthlyUsd ?? null,
    });
  }

  // Findings delta
  // Scanner IDs are sequential. A different call can take the same ID.
  const findingKey = baseSpec.project?.coverage && headSpec.project?.coverage ? stableFindingKey : (f) => f.id;
  const baseFindMap = new Map((baseSpec.findings || []).map((f) => [findingKey(f), f]));
  const headFindMap = new Map((headSpec.findings || []).map((f) => [findingKey(f), f]));
  const newFindings = [];
  const resolvedFindings = [];
  const severityChanged = [];

  for (const [id, fHead] of headFindMap) {
    if (!baseFindMap.has(id)) {
      newFindings.push(fHead);
    } else {
      const fBase = baseFindMap.get(id);
      if (fBase.sev !== fHead.sev) {
        severityChanged.push({ id: fHead.id, title: fHead.title, fromSev: fBase.sev, toSev: fHead.sev, file: fHead.file });
      }
    }
  }
  for (const [id, fBase] of baseFindMap) {
    if (!headFindMap.has(id)) {
      resolvedFindings.push(fBase);
    }
  }

  const newCritical = [
    ...newFindings.filter((f) => f.sev === "critical"),
    ...severityChanged.filter((s) => s.toSev === "critical" && s.fromSev !== "critical"),
  ];
  const newHigh = [
    ...newFindings.filter((f) => f.sev === "high"),
    ...severityChanged.filter((s) => s.toSev === "high" && s.fromSev !== "high"),
  ];
  const newCriticalCount = newCritical.length;

  const lines = [
    COMMENT_MARKER,
    `## infra-lens PR Architecture Diff — ${escapeCell(headSpec.project?.name || baseSpec.project?.name || "Project")}`,
    "",
    `**Mode:** Two-Spec PR Diff (\`${basePath}\` → \`${headPath}\`)`,
    `**Summary:** \`+${totals.addedNodes}\` added · \`-${totals.removedNodes}\` removed · \`Δ${totals.changedNodes}\` modified nodes · ${viewDeltas.length} L3 view(s) changed`,
    "",
    "### 1. Topology Delta",
    "",
    `| Scope | Nodes | Edges | Total Changes |`,
    `| :--- | :--- | :--- | :---: |`,
  ];

  for (const e of envDeltas) {
    const s = e.delta.summary;
    const label = e.tag === "modified" ? `**L2 \`${e.key}\`**` : `**L2 \`${e.key}\`** (${e.tag})`;
    lines.push(
      `| ${label} | \`+${s.addedNodes}\` · \`-${s.removedNodes}\` · \`Δ${s.changedNodes}\` | \`+${s.addedEdges}\` · \`-${s.removedEdges}\` · \`Δ${s.changedEdges}\` | **${s.totalChanges}** |`,
    );
  }
  for (const v of viewDeltas) {
    const s = v.delta.summary;
    lines.push(
      `| L3 Internals \`${escapeCell(v.key)}\` | \`+${s.addedNodes}\` · \`-${s.removedNodes}\` · \`Δ${s.changedNodes}\` | \`+${s.addedEdges}\` · \`-${s.removedEdges}\` · \`Δ${s.changedEdges}\` | ${s.totalChanges} |`,
    );
  }

  if (totals.totalChanges > 0 || viewDeltas.length > 0) {
    lines.push("", "<details>", "<summary>View detailed topology changes</summary>", "");
    for (const e of envDeltas) {
      if (e.delta.summary.totalChanges === 0) continue;
      lines.push(`**Environment \`${e.key}\`:**`);
      for (const n of e.delta.addedNodes) lines.push(`- **+ Added node** \`${n.id}\` (${escapeCell(n.label)})`);
      for (const n of e.delta.removedNodes) lines.push(`- **- Removed node** \`${n.id}\` (${escapeCell(n.label)})`);
      for (const n of e.delta.changedNodes) {
        lines.push(`- **Δ Modified node** \`${n.id}\` (${escapeCell(n.label)}): ${n.changes.map((c) => `\`${c.field}\``).join(", ")}`);
      }
      for (const edge of e.delta.addedEdges) lines.push(`- **+ Added edge** \`${edge.from} -> ${edge.to}\``);
      for (const edge of e.delta.removedEdges) lines.push(`- **- Removed edge** \`${edge.from} -> ${edge.to}\``);
      lines.push("");
    }
    for (const v of viewDeltas) {
      lines.push(`**L3 View \`${v.key}\`:**`);
      for (const n of v.delta.addedNodes) lines.push(`- **+ Added internal** \`${n.id}\` (${escapeCell(n.label)})`);
      for (const n of v.delta.removedNodes) lines.push(`- **- Removed internal** \`${n.id}\` (${escapeCell(n.label)})`);
      for (const n of v.delta.changedNodes) {
        lines.push(`- **Δ Modified internal** \`${n.id}\` (${escapeCell(n.label)}): ${n.changes.map((c) => `\`${c.field}\``).join(", ")}`);
      }
      lines.push("");
    }
    lines.push("</details>");
  }

  const canCompareCapacity = baseCap.currentRes.status !== "NOT_ASSESSED" && headCap.currentRes.status !== "NOT_ASSESSED";
  if (!canCompareCapacity) lines.push("", "Capacity not assessed. Both specs need capacity models to compare utilization.");
  else lines.push(
    "",
    "### 2. Rolling-Deploy Capacity Utilization Check",
    "",
    `| Profile | Base | Head | Utilization Delta | Head Status |`,
    `| :--- | :---: | :---: | :---: | :--- |`,
  );
  for (const r of canCompareCapacity ? capRows : []) {
    const pctDelta = r.head.utilizationPct - r.base.utilizationPct;
    const deltaStr = pctDelta === 0 ? "0%" : `${pctDelta > 0 ? "+" : ""}${pctDelta}%`;
    lines.push(
      `| **${r.name}** (${escapeCell(r.head.tierLabel)}) | ${r.base.totalPeak}/${r.base.maxCapacity} (${r.base.utilizationPct}%) | ${r.head.totalPeak}/${r.head.maxCapacity} (${r.head.utilizationPct}%) | ${deltaStr} | ${statusIcon(r.head.status)} ${statusBadge(r.head.status)} |`,
    );
  }
  if (hasOverflow) {
    const overflowRow =
      capRows.find((r) => r.name === "recommended" && r.head.status === "OVERFLOW") ||
      capRows.find((r) => r.base.status !== "OVERFLOW" && r.head.status === "OVERFLOW") ||
      capRows.find((r) => r.head.status === "OVERFLOW") ||
      capRows[capRows.length - 1];
    lines.push("", `> 🔴 **CAPACITY OVERFLOW DETECTED (\`${overflowRow.name}\`):** ${escapeCell(overflowRow.head.verdict)}`);
  }

  const canCompareCost = costRows.some((row) => row.headUsd !== null || row.baseUsd !== null);
  if (!canCompareCost) lines.push("", "Cost not assessed. No complete estimates are available.");
  else lines.push(
    "",
    "### 3. Monthly Cost Delta",
    "",
    `| Scenario | Base | Head | Delta |`,
    `| :--- | ---: | ---: | ---: |`,
  );
  for (const c of canCompareCost ? costRows : []) {
    const bStr = c.baseUsd === null ? "—" : `${fmtUsd(c.baseUsd)}/mo`;
    const hStr = c.headUsd === null ? "—" : `${fmtUsd(c.headUsd)}/mo`;
    const dStr = c.baseUsd !== null && c.headUsd !== null ? `**${fmtUsdDelta(c.baseUsd, c.headUsd)}/mo**` : "unavailable";
    lines.push(`| ${escapeCell(c.label)} | ${bStr} | ${hStr} | ${dStr} |`);
  }

  lines.push(
    "",
    "### 4. Critical & High Risk Findings Delta",
    "",
    `- **New findings:** ${newFindings.length} (🔴 ${newCritical.length} critical · 🟠 ${newHigh.length} high)`,
    `- **Resolved findings:** ${resolvedFindings.length}`,
    `- **Severity changes:** ${severityChanged.length}`,
  );

  if (newFindings.length > 0 || resolvedFindings.length > 0 || severityChanged.length > 0) {
    lines.push("", "| Change | ID | Sev | Finding | Evidence |", "| :--- | :--- | :--- | :--- | :--- |");
    for (const f of newFindings) {
      lines.push(`| **+ New** | \`${escapeCell(f.id)}\` | ${sevIcon(f.sev)} ${String(f.sev).toUpperCase()} | ${escapeCell(f.title)} | \`${escapeCell(f.file || "—")}\` |`);
    }
    for (const s of severityChanged) {
      lines.push(`| **Δ Severity** | \`${escapeCell(s.id)}\` | ${s.fromSev} → ${sevIcon(s.toSev)} ${String(s.toSev).toUpperCase()} | ${escapeCell(s.title)} | \`${escapeCell(s.file || "—")}\` |`);
    }
    for (const f of resolvedFindings) {
      lines.push(`| **- Resolved** | \`${escapeCell(f.id)}\` | ✅ ~~${String(f.sev).toUpperCase()}~~ | ${escapeCell(f.title)} | \`${escapeCell(f.file || "—")}\` |`);
    }
  } else {
    lines.push("", "_No finding additions, removals, or severity changes._");
  }

  lines.push(
    "",
    "---",
    "_Generated by [infra-lens](https://github.com/th3nolo/infra-lens) · [Try Live Studio](https://th3nolo.github.io/infra-lens/)_",
  );

  const primaryCost = costRows.find((c) => c.baseUsd !== null && c.headUsd !== null && c.baseUsd !== c.headUsd) || costRows[0];
  const costText = primaryCost && primaryCost.baseUsd !== null && primaryCost.headUsd !== null
    ? `${fmtUsd(primaryCost.baseUsd)} -> ${fmtUsd(primaryCost.headUsd)}/mo`
    : "n/a";

  return {
    markdown: lines.join("\n") + "\n",
    hasOverflow,
    newCriticalCount,
    summaryText: `Two-spec diff: +${totals.addedNodes}/-${totals.removedNodes}/Δ${totals.changedNodes} nodes (${viewDeltas.length} L3 views), overflow=${canCompareCapacity || hasOverflow ? hasOverflow : "n/a"}, cost=${costText}, newCritical=${newCriticalCount}, resolved=${resolvedFindings.length}`,
  };
}

async function upsertPrComment(markdown, token) {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath || !existsSync(eventPath) || !token) return { posted: false, reason: "not-in-pr-context" };

  let event;
  try {
    event = JSON.parse(readFileSync(eventPath, "utf8"));
  } catch {
    return { posted: false, reason: "invalid-event-json" };
  }

  const prNumber = event?.pull_request?.number || event?.issue?.number;
  const repoFullName = event?.repository?.full_name || process.env.GITHUB_REPOSITORY;
  if (!prNumber || !repoFullName) {
    return { posted: false, reason: "no-pr-number" };
  }

  const apiBase = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "infra-lens-pr-diff",
  };

  const listUrl = `${apiBase}/repos/${repoFullName}/issues/${prNumber}/comments?per_page=100`;
  const listRes = await fetch(listUrl, { headers });
  if (!listRes.ok) {
    throw new Error(`Failed to list PR comments (${listRes.status}): ${await listRes.text()}`);
  }
  const comments = await listRes.json();
  const existing = Array.isArray(comments)
    ? comments.find((c) => typeof c?.body === "string" && c.body.includes(COMMENT_MARKER))
    : null;

  if (existing) {
    const updateUrl = `${apiBase}/repos/${repoFullName}/issues/comments/${existing.id}`;
    const res = await fetch(updateUrl, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ body: markdown }),
    });
    if (!res.ok) {
      throw new Error(`Failed to update PR comment #${existing.id} (${res.status}): ${await res.text()}`);
    }
    return { posted: true, action: "updated", commentId: existing.id };
  }

  const createUrl = `${apiBase}/repos/${repoFullName}/issues/${prNumber}/comments`;
  const res = await fetch(createUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ body: markdown }),
  });
  if (!res.ok) {
    throw new Error(`Failed to create PR comment (${res.status}): ${await res.text()}`);
  }
  const created = await res.json();
  return { posted: true, action: "created", commentId: created?.id };
}

function writeGitHubOutput(name, value) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  const str = String(value ?? "");
  if (str.includes("\n")) {
    const delim = `INFRA_LENS_EOF_${Date.now()}`;
    appendFileSync(outPath, `${name}<<${delim}\n${str}\n${delim}\n`, "utf8");
  } else {
    appendFileSync(outPath, `${name}=${str}\n`, "utf8");
  }
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const baseSpecPath = (flags["base-spec"] ?? process.env.INPUT_BASE_SPEC ?? "").trim();
  const headSpecPath = (flags["head-spec"] ?? process.env.INPUT_HEAD_SPEC ?? "infra-lens/examples/acme-saas.json").trim();
  const fromEnv = (flags["from-env"] ?? process.env.INPUT_FROM_ENV ?? "").trim();
  const toEnv = (flags["to-env"] ?? process.env.INPUT_TO_ENV ?? "").trim();
  const failOnOverflow = parseBool(flags["fail-on-overflow"] ?? process.env.INPUT_FAIL_ON_OVERFLOW, false);
  const failOnCritical = parseBool(flags["fail-on-critical"] ?? process.env.INPUT_FAIL_ON_CRITICAL, false);
  const postComment = parseBool(flags["post-comment"] ?? process.env.INPUT_POST_COMMENT, true);
  const outFile = (flags.out ?? "").trim();
  const githubToken = process.env.GITHUB_TOKEN || "";

  const headSpec = readJson(headSpecPath, "head-spec");
  let result;
  if (baseSpecPath) {
    const baseSpec = readJson(baseSpecPath, "base-spec");
    result = runTwoSpecDiff(baseSpec, headSpec, baseSpecPath, headSpecPath);
  } else {
    result = runSingleSpecEnvDiff(headSpec, fromEnv, toEnv);
  }

  if (outFile) {
    const absOut = resolve(outFile);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, result.markdown, "utf8");
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.markdown + "\n", "utf8");
  }

  writeGitHubOutput("capacity-overflow", String(result.hasOverflow));
  writeGitHubOutput("new-critical-findings", String(result.newCriticalCount));
  writeGitHubOutput("report-markdown", result.markdown);

  if (postComment && githubToken && process.env.GITHUB_EVENT_PATH) {
    const commentRes = await upsertPrComment(result.markdown, githubToken);
    if (commentRes.posted) {
      process.stdout.write(`PR comment ${commentRes.action} (id: ${commentRes.commentId})\n`);
    }
  }

  process.stdout.write(result.summaryText + "\n");

  if (failOnOverflow && result.hasOverflow) {
    process.stderr.write("FAIL: Rolling-deploy capacity utilization is in OVERFLOW state (--fail-on-overflow=true).\n");
    process.exitCode = 1;
  }
  if (failOnCritical && result.newCriticalCount > 0) {
    process.stderr.write(`FAIL: Detected ${result.newCriticalCount} critical finding(s) (--fail-on-critical=true).\n`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${err.message}\n`);
  process.exitCode = 1;
});
