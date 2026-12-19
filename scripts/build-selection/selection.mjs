import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assessReceipts } from "./receipts.mjs";

/**
 * @typedef {{file:string, blob:string, line:number, endLine:number, excerpt:string}} Citation
 * @typedef {Citation & {repository:string, revision:string, tree:string}} Source
 * @typedef {{key:string, is:string, domain:string[]}} Condition
 * @typedef {{kind:"compile"|"member"|"generate"|"target"|"artifact", to:string,
 *   basis:"declared"|"inferred", conditions:Condition[], evidence:Citation[]}} Step
 * @typedef {{target:string, mode:"built-in"|"module"|"binary"|"library"|"archive",
 *   platform:string, complete:boolean, steps:Step[],
 *   packageIntent?:{destination:string, evidence:Citation[]}}} Route
 * @typedef {{kind:"synthetic"|"captured", platform:string, complete:boolean,
 *   facts:Record<string,string|null>, captureDigest?:string}} Configuration
 * @typedef {{schemaVersion:1, adapter:string, source:Source, config:Configuration,
 *   targets:string[], routes:Route[], builds?:import("./receipts.mjs").Build[],
 *   receipts?:import("./receipts.mjs").Receipt[]}} Request
 * @typedef {"selected"|"excluded"|"unknown"} Status
 * @typedef {{status:Status, complete:boolean, mode:Route["mode"]|null,
 *   path:(Step & {from:string, truth:boolean|null})[], gaps:{code:string, key?:string}[],
 *   packageIntent?:Route["packageIntent"]|null}} Selection
 * @typedef {{schemaVersion:1, adapter:string, source:Source, config:Configuration, configDigest:string,
 *   union:{status:Status, complete:boolean}, targets:{target:string, selection:Selection,
 *   measured:import("./receipts.mjs").Measured}[], rejected:{target:string,stage:string,
 *   evidenceDigest:string,code:string,fields:string[]}[]}} Report
 */

const nonempty = s => typeof s === "string" && s.trim() !== "";
const oid = s => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
const list = xs => Array.isArray(xs) && xs.length > 0;
const record = x => x != null && typeof x === "object" && !Array.isArray(x);
const distinct = xs => xs.every(nonempty) && new Set(xs).size === xs.length;

// Only JSON inputs. Keep path order, but never let object insertion order affect identity.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!record(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
}

// Every citation inherits the source revision. A projection must not splice
// two blobs or two incompatible readings of a line into the same path.
function citationsFor(source) {
  const files = new Map();
  return site => {
    assert.ok(nonempty(site.file) && site.file.split("/").every(p => p && p !== "." && p !== "..")
      && oid(site.blob) && Number.isSafeInteger(site.line) && site.line > 0 && nonempty(site.excerpt)
      && site.endLine === site.line + site.excerpt.split("\n").length - 1, "invalid source citation");
    for (const field of ["repository", "revision", "tree"]) {
      if (Object.hasOwn(site, field)) assert.equal(site[field], source[field], "mixed source pins");
    }
    if (!files.has(site.file)) files.set(site.file, { blob: site.blob, lines: new Map() });
    const { blob, lines } = files.get(site.file);
    assert.equal(blob, site.blob, "conflicting source blobs");
    site.excerpt.split("\n").forEach((text, offset) => {
      const n = site.line + offset;
      if (lines.has(n)) assert.equal(lines.get(n), text, "conflicting source lines");
      lines.set(n, text);
    });
  };
}

/** A predicate outside the reviewed domain is unknown, never negative evidence. */
function evaluateCondition({ key, is, domain }, facts, gaps) {
  assert.ok(nonempty(key) && list(domain) && distinct(domain) && domain.includes(is), "invalid condition");
  const value = Object.hasOwn(facts, key) ? facts[key] : null;
  if (!domain.includes(value)) gaps.push({ code: value === null ? "missing_fact" : "unmodeled_value", key });
  return { key, is, domain: [...domain].sort(), value, truth: domain.includes(value) ? value === is : null };
}

function evaluateRoute(route, source, config, citation) {
  if (!route) return { status: "unknown", complete: false, mode: null, path: [],
    packageIntent: null, gaps: [{ code: "missing_target" }] };
  const { target, platform, mode, steps, packageIntent = null } = route;
  if (packageIntent !== null) {
    assert.ok(nonempty(packageIntent.destination) && list(packageIntent.evidence), "uncited package intent");
    packageIntent.evidence.forEach(citation);
  }
  assert.ok(["built-in", "module", "binary", "library", "archive"].includes(mode)
    && nonempty(platform) && typeof route.complete === "boolean", "invalid target scope");
  assert.ok(list(steps) && steps.at(-1).kind === "artifact" && steps.at(-1).to === target
    && steps.at(-2)?.kind === "target" && steps.some(s => s.kind === "compile"), "incomplete route shape");
  const gaps = [];
  if (config.platform !== platform) gaps.push({ code: "platform_mismatch", expected: platform });
  if (!config.complete) gaps.push({ code: "partial_configuration" });
  if (!route.complete) gaps.push({ code: "partial_model" });
  let from = source.file;
  const requirements = new Map();
  const path = steps.map(({ kind, basis, to, conditions, evidence }, index) => {
    assert.ok(["declared", "inferred"].includes(basis), "unknown evidence basis");
    assert.ok(nonempty(to) && Array.isArray(conditions) && list(evidence), "missing step evidence");
    assert.ok(index >= steps.length - 2 || ["compile", "member", "generate"].includes(kind), "invalid step kind");
    evidence.forEach(citation);
    if (kind === "generate") gaps.push({ code: "unsupported_generator", output: to });
    const checks = conditions.map(c => evaluateCondition(c, config.facts, gaps));
    for (const { key, is } of checks) {
      if (requirements.has(key) && requirements.get(key) !== is) gaps.push({ code: "contradictory_condition", key });
      requirements.set(key, is);
    }
    const truth = kind === "generate" || checks.some(c => c.truth === null) ? null : checks.every(c => c.truth);
    const edge = { from, to, kind, basis, conditions: checks, truth, evidence };
    from = to;
    return edge;
  });
  // A false predicate can close only the complete, explicitly bounded route.
  const status = gaps.length ? "unknown" : path.every(edge => edge.truth) ? "selected" : "excluded";
  return { status, complete: gaps.length === 0, platform, mode, path, gaps, packageIntent };
}

/**
 * @param {Request} request A projection of one source and one configuration.
 * @returns {Report}
 */
export function evaluate(request) {
  const { schemaVersion, adapter, source, config, targets, routes, builds = [], receipts = [] } = request;
  assert.ok(schemaVersion === 1 && nonempty(adapter) && /^[a-z][a-z0-9-]*\/\d+$/.test(adapter), "unknown projection version");
  assert.ok(nonempty(source.repository) && oid(source.revision) && oid(source.tree), "unpinned source");
  const citation = citationsFor(source);
  citation(source);
  assert.ok(nonempty(config.platform) && typeof config.complete === "boolean" && record(config.facts)
    && Object.values(config.facts).every(x => x === null || nonempty(x)), "invalid configuration");
  assert.ok(config.kind === "synthetic" || (config.kind === "captured" && nonempty(config.captureDigest)
    && /^[0-9a-f]{64}$/.test(config.captureDigest)),
    "configuration needs an origin and captured inputs need a digest");
  assert.ok(list(targets) && distinct(targets) && Array.isArray(routes)
    && distinct(routes.map(r => r.target)) && routes.every(r => targets.includes(r.target)), "ambiguous target scope");
  const ordered = [...targets].sort();
  const configDigest = createHash("sha256").update(JSON.stringify(canonical({ config, targets: ordered }))).digest("hex");
  const rows = ordered.map(target => ({
    target, selection: evaluateRoute(routes.find(r => r.target === target), source, config, citation),
  }));
  const complete = rows.every(r => r.selection.complete);
  const union = rows.some(r => r.selection.status === "selected") ? "selected" : complete ? "excluded" : "unknown";
  const { measured, rejected } = assessReceipts({ source, config, configDigest, rows, builds, receipts });
  return canonical({ schemaVersion, adapter, source, config, configDigest, union: { status: union, complete },
    targets: rows.map(row => ({ ...row, measured: measured.get(row.target) })), rejected });
}
