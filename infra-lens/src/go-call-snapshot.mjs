import { autoLayoutSpec } from "./layout.mjs";

const toShort = (value, limit) => value.length <= limit ? value : value.slice(0, limit - 1) + "…";
const location = at => `${at.repo}@${at.revision}:${at.file}:${at.line}`;
const manifest = at => `${at.repo}@${at.revision}:${at.moduleDir === "." ? "" : at.moduleDir + "/"}go.mod`;

const explanations = {
  "bounded-no-direct-call": "No direct qualified call observed in the eligible matching import files; other call forms and runtime behavior are outside scope.",
  "unknown-target-parse-incomplete": "Target parsing did not complete; no negative inference is supported.",
  "unknown-source-parse-incomplete": "Some source parsing failed; additional calls remain unknown.",
  "unknown-missing-or-ambiguous-function": "A unique pinned function declaration was not established.",
  "unknown-no-evaluated-edge": "No eligible matching exact-pin import edge was evaluated; this is not evidence of call absence.",
  "observed-direct-call": "Direct qualified call observed in pinned source, not a runtime trace.",
};

// Build a new portable authored snapshot from a resolved query. Never import
// an arbitrary saved report as verified evidence or mix relations with a deployment.
export function goCallSnapshot(report) {
  const { from, to, importPath } = report.query;
  const symbols = report.symbolEvidence;
  const target = report.snapshots.find(s => s.id === to);
  if (!target || !symbols || !importPath) throw Error("--snapshot requires --symbol, --import and a versioned --to.");
  const edgeBySource = new Map(report.edges.map(e => [e.from, e]));
  const bySource = new Map(symbols.rows.map(e => [e.from, e]));
  const ids = new Set([to, ...report.scanned.map(s => s.id)]);
  const selected = report.snapshots.filter(s => ids.has(s.id));
  const edges = [], sourceScopes = [];
  const nodes = selected.map(s => {
    const row = bySource.get(s.id);
    const status = s.id === to ? "target" : row?.status === "observed" ? "observed-direct-call" :
      row?.status === "no-direct-call-observed" ? "bounded-no-direct-call" :
      row ? "unknown-" + row.status : "unknown-no-evaluated-edge";
    if (s.id !== to) sourceScopes.push({ id: s.id, status, detail: explanations[status] });
    if (row?.calls.length && row.definitions.length === 1) {
      const edge = edgeBySource.get(s.id);
      const sourceCall = {
        kind: "direct-qualified-go-call", direction: "caller-to-target", symbol: symbols.symbol, importPath,
        sites: row.calls, definition: row.definitions[0], requirement: edge.requirement,
      };
      edges.push({
        from: s.id, to, label: toShort("calls " + symbols.symbol, 28), kind: sourceCall.kind,
        file: location(row.calls[0]), definitions: [location(row.definitions[0])], sourceCall,
      });
    }
    return {
      id: s.id, label: toShort(s.repo.split("/")[1] + (s.moduleDir === "." ? "" : "/" + s.moduleDir), 26),
      sub: toShort(s.module, 34), repo: s.repo, status: ["target", "observed-direct-call"].includes(status) ? "ok" : "warn",
      badge: s.id === to ? "Pinned target" : toShort(status.replace(/-/g, " "), 26),
      role: s.id === to ? "Pinned package target" : "Authorized source module", tech: "Go",
      files: [manifest(s), ...(row?.calls.map(location) ?? [])],
      notes: `${s.repo} @ ${s.revision}. ${explanations[status] ?? "Only incoming direct syntax connections to this target are shown."}`,
    };
  });
  const unavailable = report.inventory?.repositories.filter(r => r.status !== "go-modules-observed")
    .map(r => ({ repo: r.repo, status: r.status })) ?? [];
  const sourceQuery = {
    kind: "go-direct-call-snapshot", direction: "caller-to-target", from, to, importPath,
    symbol: symbols.symbol, bound: "exact authorized pins, eligible import files, direct qualified calls only",
    buildSelectionVerified: false, runtimeVerified: false, sourceScopes, unavailable,
  };
  return autoLayoutSpec({
    readOnly: true, schemaVersion: "2.3.0", specVersion: "2.3", locale: "en",
    project: {
      id: "go-call-snapshot", name: "Pinned Go source calls", org: report.inventory?.organization || "Pinned catalog",
      subtitle: "Static source relationships, not a deployment", tagline: "Only exact caller → target edges",
      repos: selected.map(s => ({ name: s.repo + ":" + s.moduleDir, head: s.revision, stack: "Go" })),
    },
    defaultEnv: "source", defaultNode: target.id, flowLabels: { all: "All" },
    environments: { source: {
      name: "Pinned Go source calls (not runtime)", shortName: "Source", bannerTone: "warning",
      bannerText: `Incoming to ${importPath}.${symbols.symbol} at ${target.revision}: ${edges.length} observed caller modules. Bounded source query, not whole-org or runtime evidence. ${unavailable.length} inventory entries outside Go coverage.`,
      nodes, edges,
    } },
    sourceQuery, findings: [], checklist: [],
  }, { force: true });
}
