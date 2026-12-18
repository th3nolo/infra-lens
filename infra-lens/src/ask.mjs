import { computeBlastRadius, getView } from "./core.mjs";
import { findPath } from "./path.mjs";
import { whyFinding } from "./why-finding.mjs";

const token = "([A-Za-z0-9][A-Za-z0-9_.:@/-]{0,127})";
const templates = [
  ["path", ["path from {id} to {id}", "shortest path from {id} to {id}", "ruta de {id} a {id}"]],
  ["owner", ["who owns {id}", "quién es dueño de {id}"]],
  ["severity", ["severity of finding {id}", "severidad del hallazgo {id}"]],
  ["incoming", ["what directly depends on {id}", "qué depende directamente de {id}"]],
  ["outgoing", ["what does {id} directly depend on", "de qué depende directamente {id}"]],
].flatMap(([kind, texts]) => texts.map(text => [kind, new RegExp("^" + text.replaceAll("{id}", token) + "$", "iu")]));
const examples = ["path from api to db", "who owns api", "severity of finding F1",
  "what directly depends on db", "what does api directly depend on"];
const declineReasons = new Map(Object.entries({
  "unsupported-question": "The question does not match a supported fixed template.",
  "unknown-snapshot-view": "The requested view is not in this snapshot.",
  "unknown-node": "A requested node is not in this snapshot view.",
  "owner-not-recorded": "The node is in this snapshot, but its owner was not recorded.",
  "finding-not-unique-or-unavailable": "No unique finding with that ID was found in the requested view.",
  "severity-not-recorded": "The finding is in this snapshot, but its severity was not recorded.",
  "incomplete-or-oversized-view": "The requested view is incomplete or exceeds the query limits.",
  "no-eligible-neighbor-evidence": "This source snapshot did not establish eligible direct-neighbor evidence.",
  "outside-view": "The endpoints are not both in the requested view.",
  "different-views": "The endpoints are present but do not share a view.",
  "hop-limit": "The path search stopped at its hop limit.",
  "bounded-no-direct-call": "The eligible source files did not establish a direct qualified call.",
  "observed-direct-call": "The source scope records a call, but the requested path was not established.",
  "outside-queried-direction": "The path is outside the direction covered by this source snapshot.",
  "unknown-no-evaluated-edge": "No eligible source edge was evaluated for these endpoints.",
  "unknown-target-parse-incomplete": "The target source could not be parsed completely.",
  "unknown-source-parse-incomplete": "The caller source could not be parsed completely.",
  "unknown-missing-or-ambiguous-function": "A unique target function was not established.",
}));
const missing = (code, details = {}) => ({
  answered: false,
  reason: declineReasons.get(code) ?? "The available evidence did not establish an answer.",
  code,
  ...(code === "unsupported-question" ? { available: examples } : {}),
  ...details,
});
const answer = (plan, rows, citations, details = {}) => ({ answered: true, scope: "saved-snapshot", runtimeVerified: false, plan, rows, citations, ...details });
const MAX_NODES = 10000;
const MAX_EDGES = 100000;

export function askSnapshot(spec, args = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args) ||
      Object.keys(args).some(key => !["question", "env"].includes(key)) ||
      typeof args.question !== "string" || !args.question.trim() || args.question.length > 300 ||
      (args.env !== undefined && (typeof args.env !== "string" || !args.env.trim()))) {
    throw new Error("infra_ask expects a question of 1–300 characters and an optional exact env key.");
  }
  const question = args.question.normalize("NFC").trim().replace(/^¿/, "").replace(/\?$/, "").trim();
  const parsed = templates.flatMap(([kind, pattern]) => {
    const match = pattern.exec(question);
    return match ? [{ kind, first: match[1], second: match[2] }] : [];
  });
  if (parsed.length !== 1) return missing("unsupported-question");
  const [{ kind, first: firstToken, second: secondToken }] = parsed;
  const env = args.env ?? spec.defaultEnv ?? Object.keys(spec.environments || {})[0];
  if (!Object.hasOwn(spec.environments || {}, env) && !Object.hasOwn(spec.views || {}, env)) return missing("unknown-snapshot-view");

  if (kind === "severity") {
    const plan = { tool: "infra_why_finding", args: { findingId: firstToken, env } };
    let row;
    try {
      row = whyFinding(spec, firstToken, { env });
    } catch (error) {
      if (/^(Finding not found|Ambiguous findingId)/.test(error.message)) return missing("finding-not-unique-or-unavailable", { plan });
      throw error;
    }
    if (typeof row.severity.level !== "string" || !row.severity.level) return missing("severity-not-recorded", { plan });
    return answer(plan, [{ id: firstToken, severity: row.severity.level }], [{ findingId: firstToken, fields: ["id", "sev"] }]);
  }

  const graph = getView(spec, env);
  if (!Array.isArray(graph?.nodes) || graph.nodes.length > MAX_NODES ||
      !Array.isArray(graph.edges) || graph.edges.length > MAX_EDGES) return missing("incomplete-or-oversized-view");
  const nodeIds = new Set(graph.nodes.map(n => n?.id));
  if (nodeIds.size !== graph.nodes.length || [...nodeIds].some(id => typeof id !== "string" || !id.trim()) ||
      graph.edges.some(edge => !nodeIds.has(edge?.from) || !nodeIds.has(edge.to))) return missing("incomplete-or-oversized-view");
  // Resolve only names displayed by scan-org in this view. Keep positional
  // IDs in plans and citations so the underlying snapshot tools can replay them.
  const aliases = new Map();
  if (env === "organization" && spec.project?.id === "organization-dependencies" && Array.isArray(spec.org?.repos)) {
    const scanned = new Set(spec.org.repos.map(repo => repo?.id));
    for (const node of graph.nodes) {
      if (typeof node.repo !== "string" || !node.repo.includes("/") || !scanned.has(node.repo)) continue;
      aliases.set(node.repo, aliases.has(node.repo) ? null : node.id);
    }
  }
  const resolveNode = id => nodeIds.has(id) ? id : aliases.get(id) ?? id;
  const first = resolveNode(firstToken);
  const second = resolveNode(secondToken);
  if (kind === "path") {
    const plan = { tool: "infra_path", args: { from: first, to: second, view: env } };
    const row = findPath(spec, plan.args);
    if (!row.found) {
      const bounded = !row.sourceScope || row.sourceScope.status === "bounded-no-direct-call";
      if (row.reason !== "disconnected" || !bounded) return missing(row.sourceScope?.status ?? row.reason, { plan });
      return answer(plan, [], [first, second].map(nodeId => ({ nodeId, view: env, fields: ["nodes[].id", "edges[].from", "edges[].to"] })),
        { outcome: "no-path-observed", ...(row.sourceScope ? { sourceScope: row.sourceScope } : {}) });
    }
    const citations = row.nodes.map(nodeId => ({ nodeId, view: env, fields: ["nodes[].id"] }));
    for (const edge of row.edges) citations.push({ view: env, edgeIndex: edge.index, from: edge.from, to: edge.to,
      fields: ["edges[].from", "edges[].to", "edges[].evidence", "edges[].file", "edges[].inferred"] });
    return answer(plan, [row], citations, { outcome: "path-observed" });
  }

  const plan = { tool: "infra_blast_radius", args: { nodeId: first, view: env }, projection: kind };
  if (!nodeIds.has(first)) return missing("unknown-node", { plan });
  const result = computeBlastRadius(spec, env, first);
  const scope = { nodeId: first, view: env, fields: ["nodes[].id"] };
  if (kind === "owner") {
    const { owner, ownerSource } = result.origin;
    if (owner === "no owner recorded") return missing("owner-not-recorded", { plan });
    return answer(plan, [{ id: first, owner, ...(ownerSource ? { ownerSource } : {}) }],
      [{ ...scope, fields: ["nodes[].id", "nodes[].owner", "nodes[].owners", ...(ownerSource ? ["nodes[].ownerSource"] : [])] }]);
  }
  const direction = kind === "incoming" ? "upstream" : "downstream";
  const rows = [];
  const citations = [scope];
  // The alternate witness can be the relevant one when a node is both a caller and a target.
  for (const impact of result.directImpacted) {
    const hop = [impact, impact.alternateHop].find(h => h?.direction === direction && h.hop === 1 && h.via === first &&
      (kind === "incoming" ? h.edge?.to === first && h.edge?.from === impact.id
        : h.edge?.from === first && h.edge?.to === impact.id));
    if (!hop) continue;
    const { edge, evidence, reference, sourceCall, sourceWitness, reason } = hop;
    rows.push({ id: impact.id, direction: kind, hop: 1, edge, inferred: hop.inferred === true,
      ...(evidence ? { evidence } : {}), ...(reference ? { reference } : {}),
      ...(sourceCall ? { sourceCall } : {}), ...(sourceWitness ? { sourceWitness } : {}), ...(reason ? { reason } : {}) });
    citations.push({ nodeId: impact.id, view: env, edge: { from: edge.from, to: edge.to }, fields: ["nodes[].id", "edges[].from", "edges[].to", "edges[].evidence", "edges[].file", "edges[].inferred"] });
  }
  // A source-query snapshot can omit candidate repositories and call forms.
  if (!rows.length && spec.sourceQuery?.kind === "go-direct-call-snapshot") return missing("no-eligible-neighbor-evidence", { plan });
  return answer(plan, rows, citations, { outcome: rows.length ? "direct-neighbors-recorded" : "no-direct-neighbor-observed" });
}
