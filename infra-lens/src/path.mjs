import { edgeProvenance } from "./core.mjs";

export const DEFAULT_PATH_HOPS = 12;
export const MAX_PATH_HOPS = 64;
const MAX_VISITED = 10_000;
const MAX_EDGES = 100_000;
const MAX_ROUTES = 5;
const MAX_FRONTIER = 32;

function checkArguments(args) {
  for (const key of Object.keys(args)) {
    if (!["from", "to", "env", "view", "maxHops"].includes(key)) throw new Error("Unknown infra_path argument: " + key);
  }
  for (const key of ["from", "to", "env", "view"]) {
    if ((key === "env" || key === "view") && args[key] === undefined) continue;
    if (typeof args[key] !== "string" || !args[key].trim()) throw new Error("Expected a non-empty " + key + " ID.");
  }
  const { maxHops = DEFAULT_PATH_HOPS } = args;
  if (!Number.isInteger(maxHops) || maxHops < 0 || maxHops > MAX_PATH_HOPS) {
    throw new Error("maxHops must be an integer from 0 to " + MAX_PATH_HOPS + ".");
  }
}

// Looking up IDs in other views can explain a miss, never create a link.
function locateEndpoints(spec, from, to) {
  const groups = [...Object.entries(spec.environments || {}), ...Object.entries(spec.views || {})];
  const locations = id => groups
    .filter(([, group]) => Array.isArray(group?.nodes) && group.nodes.some(n => n?.id === id))
    .map(([key]) => key);
  const fromViews = locations(from), toViews = locations(to);
  const reason = !fromViews.length || !toViews.length ? "unknown-node"
    : fromViews.some(key => toViews.includes(key)) ? "outside-view" : "different-views";
  return { reason, fromViews, toViews };
}

// Parents always point one layer back. Walk only enough of the shortest-path
// DAG to fill the response, even when the number of complete paths is huge.
function routesTo(from, to, parents, edges) {
  const routes = [], reversed = [];
  function collect(id) {
    if (routes.length === MAX_ROUTES) return true;
    if (id === from) {
      const steps = reversed.slice().reverse().map(index => {
        const edge = edges[index];
        return { index, from: edge.from, to: edge.to, label: edge.label ?? "", ...edgeProvenance(edge) };
      });
      routes.push({ nodes: [from, ...steps.map(e => e.to)], edges: steps });
      return false;
    }
    for (const index of parents.get(id)) {
      reversed.push(index);
      if (collect(edges[index].from)) return true;
      reversed.pop();
    }
    return false;
  }
  const alternativesTruncated = collect(to);
  const [first, ...alternatives] = routes;
  return { found: true, hopCount: first.edges.length, ...first, alternatives, alternativesTruncated };
}

/** Shortest directed routes in one saved view, in breadth-first discovery order. */
export function findPath(spec, args = {}) {
  checkArguments(args);
  const { from, to, maxHops = DEFAULT_PATH_HOPS } = args;
  const key = args.view ?? args.env ?? spec.defaultEnv ?? Object.keys(spec.environments || {})[0];
  const result = { from, to, view: key ?? null, maxHops, found: false };
  const scope = [spec.environments, spec.views].find(group => group && Object.hasOwn(group, key));
  if (!scope) return { ...result, reason: "unknown-view" };
  const view = scope[key];
  const incomplete = { ...result, reason: "incomplete-view" };
  if (!Array.isArray(view?.nodes) || !Array.isArray(view.edges)) return incomplete;
  const ids = new Set();
  for (const node of view.nodes) {
    if (typeof node?.id !== "string" || !node.id.trim() || ids.has(node.id)) return incomplete;
    ids.add(node.id);
  }
  if (!ids.has(from) || !ids.has(to)) return { ...result, ...locateEndpoints(spec, from, to) };

  const distance = new Map([[from, 0]]), parents = new Map();
  let layer = [from];
  const stop = reason => ({
    ...result, reason, lastReachable: layer.at(-1),
    frontier: layer.slice(-MAX_FRONTIER), frontierSize: layer.length,
  });
  if (from === to) return { ...result, ...routesTo(from, to, parents, view.edges) };
  if (view.edges.length > MAX_EDGES) return stop("edge-limit");
  const outgoing = new Map();
  for (const [index, edge] of view.edges.entries()) {
    if (!ids.has(edge?.from) || !ids.has(edge.to)) return incomplete;
    if (edge.from === edge.to) continue;
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(index);
  }

  for (let depth = 1; ; depth++) {
    const next = [];
    for (const id of layer) {
      for (const index of outgoing.get(id) || []) {
        const target = view.edges[index].to;
        if (!distance.has(target)) {
          if (depth > maxHops) return stop("hop-limit");
          if (distance.size >= MAX_VISITED) return stop("node-limit");
          distance.set(target, depth);
          parents.set(target, []);
          next.push(target);
        }
        if (distance.get(target) === depth) parents.get(target).push(index);
      }
    }
    // Finish this layer before returning so equal-length alternatives survive.
    if (distance.has(to)) return { ...result, ...routesTo(from, to, parents, view.edges) };
    if (!next.length) return stop("disconnected");
    layer = next;
  }
}
