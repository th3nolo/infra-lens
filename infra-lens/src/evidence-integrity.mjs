import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, isAbsolute, sep } from "node:path";
import { observationKey, snapshotKey, sourceRecord } from "./snapshot-identity.mjs";

// Paths come from an untrusted snapshot. Source roots and inventories can
// only be supplied by the caller. Never use project.repoPath or the cwd.
function safePath(file) {
  return typeof file === "string" && !/[:\\\x00-\x1f]/.test(file) &&
    file.split("/").every(p => p && !/[. ]$/.test(p) && !/^\.git$|^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(p));
}

function readSource(root, file) {
  let path = root;
  for (const part of file.split("/")) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw Error("symbolic link");
  }
  const rel = relative(root, realpathSync(path));
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep) || !lstatSync(path).isFile()) {
    throw Error("outside source");
  }
  return readFileSync(path);
}

export function parseCitation(value) {
  const match = typeof value === "string" && /^([^:\r\n]+)(?::([1-9]\d*)(?:-([1-9]\d*))?)?$/.exec(value);
  if (!match || !safePath(match[1])) return null;
  const start = Number(match[2] || 0), end = Number(match[3] || start);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
  return { file: match[1], start, end };
}

export function sourceOptions(argv, inputPath) {
  const sources = new Map();
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!["--source", "--inventory", "--revision"].includes(key)) continue;
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw Error("Missing argument for " + key);
    const [, repo, path] = /^(?:([\w./-]+)=)?(.+)$/.exec(value) || [];
    if (!path || path.startsWith("=")) throw Error("Invalid source argument for " + key);
    const name = repo || "*";
    if (!sources.has(name)) sources.set(name, {});
    const source = sources.get(name);
    if (Object.hasOwn(source, key.slice(2))) throw Error("Duplicate " + key + " for " + name);
    if (key === "--source") source.source = realpathSync(path);
    if (key === "--revision") source.revision = path;
    if (key === "--inventory") {
      if (inputPath && realpathSync(path) === realpathSync(inputPath)) throw Error("Use an independent inventory, separate from the report.");
      const input = JSON.parse(readFileSync(path, "utf8"));
      source.inventory = input.scanMeta?.inventory ?? input.files;
      if (!source.inventory) throw Error("Expected an independent scan or a files inventory");
      source.commit = input.scanMeta?.commitSha ?? input.revision;
      source.findings = new Map((input.findings || []).map(f => [f.origin?.ref, f]));
    }
  }
  return { sources, requireSource: argv.includes("--verify-source") || sources.size > 0 };
}

const validRecord = rec => rec && Number.isSafeInteger(rec.lines) && rec.lines >= 0 && /^[0-9a-f]{64}$/.test(rec.sha256);
const same = (a, b) => a.sha256 === b.sha256 && a.lines === b.lines;

export function validateEvidence(spec, { sources = new Map(), requireSource = false } = {}) {
  const errors = [], ids = new Map(), refs = new Set(), checked = new Map();
  const meta = spec.scanMeta, inventory = meta?.inventory;
  const get = (map, k) => map && Object.hasOwn(map, k) ? map[k] : undefined;
  const raw = spec.findings || [];
  const workspace = spec.project?.repos || [];
  let verified = 0, unverified = 0, supporting = 0;
  if (requireSource && !sources.size) errors.push("Source verification requires --source or --inventory.");
  if (inventory) {
    const files = spec.project?.coverage?.analyzed;
    if (!Array.isArray(files) || new Set(files).size !== files.length || files.length !== Object.keys(inventory).length ||
        files.some(file => !validRecord(get(inventory, file)))) errors.push("Scan inventory and analyzed files disagree.");
    if (meta.snapshotId !== snapshotKey(meta, raw, spec.evidence, spec.project?.coverage)) errors.push("Saved observations differ from the original snapshot. Preserve them and add a review.");
  }
  if (meta?.snapshotId && !inventory) errors.push("Original scan inventory missing.");
  function check(f, label, scanned, support = false) {
    if (!f || typeof f !== "object") { errors.push(label + " missing citation"); return; }
    const loc = parseCitation(f.file);
    const fail = issue => errors.push(label + " (" + f.id + ") " + issue);
    const e = f.evidence;
    const anchor = e?.kind === "absent";
    if (!support && scanned && inventory) {
      if (f.origin?.kind !== "scanner" || f.origin.ref !== observationKey(f, inventory)) fail("observation reference mismatch");
      if (refs.has(f.origin?.ref)) fail("duplicate observation reference");
      refs.add(f.origin?.ref);
    }
    if (anchor && (!e.scope?.pattern || !Array.isArray(e.scope.globs) || !e.scope.globs.length ||
        !Number.isSafeInteger(e.scope.fileCount) || e.scope.fileCount < 1)) fail("missing absence search scope");
    // A project-level search without a service signal makes no file claim.
    // It may be structurally valid but cannot count as a verified citation.
    if (scanned && !support && anchor && e.attribution === "project") {
      if (e.file !== null || f.file !== null || e.trigger || e.line != null || e.column != null ||
          e.endLine != null || f.excerpt != null) fail("citation must match project scope");
      unverified++;
      return;
    }
    if (!loc) return fail("invalid citation or unsafe path");
    if (e && e.file !== loc.file) fail("citation must match evidence");
    if (anchor) {
      const t = e.trigger;
      const legacy = !t && e.attribution == null && !loc.start;
      const service = scanned && e.attribution === "service" && t?.kind === "service" &&
        t.file === loc.file && loc.start && t.line === loc.start && loc.start === loc.end &&
        f.file === t.file + ":" + t.line && (!f.subject?.entry || f.subject.entry === t.file) &&
        (!e.scope?.entry || e.scope.entry === t.file);
      if (e.line != null || e.endLine != null || e.column != null || (!legacy && !service)) {
        fail("citation must match evidence");
      }
    } else if (!loc.start) fail("a positive observation needs a line or range");
    else if (e && (e.line !== loc.start || (e.endLine ?? e.line) !== loc.end)) fail("citation must match evidence");
    const record = scanned ? get(inventory, loc.file) : undefined;
    if (inventory && scanned && (!record || loc.end > record.lines)) fail("citation outside saved source bounds");
    const repo = e?.repo || f.repo;
    const source = sources.get(repo) || sources.get("*");
    if (!source?.source && !source?.inventory) {
      unverified++;
      if (requireSource) fail("no independent source for " + (repo || "this repository"));
      return;
    }
    const revisions = [e?.revision, f.revision, scanned ? meta?.commitSha : null].filter(Boolean);
    if (new Set(revisions).size > 1) return fail("inconsistent source revisions");
    const stated = e?.revision || f.revision || (scanned && meta?.commitSha) ||
      workspace.find(r => r.name === repo && /^[a-f0-9]{40,64}$/i.test(r.head || ""))?.head;
    if (source.commit && source.revision && source.commit !== source.revision) return fail("trusted inventory revision differs from requested revision");
    if (stated && (source.commit || source.revision) && stated !== (source.commit || source.revision)) return fail("different source revision");
    if (stated && !(source.commit || source.revision)) return fail("pin the source revision explicitly");
    const trusted = get(source.inventory, loc.file);
    if (source.inventory && !validRecord(trusted)) return fail("missing file or digest in trusted inventory");
    let actual = trusted, lines;
    if (source.source) {
      const key = JSON.stringify([source.source, loc.file]);
      if (!checked.has(key)) {
        try {
          const bytes = readSource(source.source, loc.file);
          checked.set(key, { record: sourceRecord(bytes), lines: bytes.toString("utf8").split(/\r?\n/) });
        } catch {
          return fail("citation file missing or unsafe in supplied source");
        }
      }
      const content = checked.get(key);
      actual = content.record;
      lines = content.lines;
    }
    if ((trusted && !same(actual, trusted)) || (record && !same(actual, record))) return fail("source digest mismatch");
    if (loc.end > actual.lines) return fail("line outside source bounds");
    if (loc.start && lines && e?.column != null &&
        (!Number.isSafeInteger(e.column) || e.column <= 0 || e.column > lines[loc.start - 1].length)) {
      return fail("column outside source bounds");
    }
    if (f.excerpt != null) {
      if (typeof f.excerpt !== "string" || !Number.isSafeInteger(f.excerptStartLine) || f.excerptStartLine < 1 || anchor) return fail("invalid excerpt anchor");
      const offset = f.excerptStartLine - 1, excerpt = f.excerpt.replaceAll("\r\n", "\n");
      const end = offset + excerpt.split("\n").length;
      // A trailing LF terminates the last physical line. Keep the empty split
      // element in the slice below so the terminator must match the source.
      const lastLine = excerpt.endsWith("\n") ? end - 1 : end;
      if (offset >= loc.start || lastLine < loc.start || lastLine > actual.lines) return fail("excerpt misses its cited line");
      const saved = source.findings?.get(f.origin?.ref);
      if (lines ? lines.slice(offset, end).join("\n") !== excerpt :
        (!saved || saved.excerpt !== f.excerpt || saved.excerptStartLine !== f.excerptStartLine)) {
        return fail("excerpt differs from source or cannot be verified");
      }
    }
    if (support) supporting++;
    else verified++;
  }
  function item(f, label, scanned) {
    if (typeof f?.id !== "string" || !f.id.trim() || f.id !== f.id.trim()) {
      errors.push(label + " needs a nonempty finding ID");
      return;
    }
    if (ids.has(f.id)) errors.push("Duplicate finding ID " + f.id + " in " + ids.get(f.id) + " and " + label);
    else ids.set(f.id, label);
    check(f, label, scanned);
  }
  raw.forEach((f, i) => item(f, "findings[" + i + "]", Boolean(spec.project?.coverage)));
  // Check the exact references used to explain a configuration or attachment,
  // including delegated builds. Never treat an arbitrary string as a path.
  if (inventory) {
    const seen = new Set();
    const visit = (item, label) => {
      if (!item || typeof item !== "object") return;
      if (item.file && item.line != null) {
        const key = item.file + ":" + item.line;
        if (!seen.has(key)) {
          seen.add(key);
          check({ id: key, file: key }, label, true, true);
        }
      }
      for (const [k, child] of Object.entries(item)) {
        if (child && typeof child === "object") visit(child, label + "." + k);
      }
    };
    for (const group of ["controlScopes", "imageCoverage", "ciComposeBuilders", "controls", "go", "ciImageBuild", "goListeners", "embeddedStores", "requestBounds", "goLimiters"]) visit(spec.evidence?.[group], group);
    for (const pkg of workspace) visit(pkg?.go?.evidence, "Go package");
  }
  for (const [i, f] of (spec.assessmentPlan?.reviews || []).entries()) {
    item(f, "reviews[" + i + "]", false);
    for (const [j, evidence] of (f.counterEvidence || []).entries()) {
      check({ ...evidence, id: f.id }, "reviews[" + i + "].counterEvidence[" + j + "]", false);
    }
  }
  for (const p of spec.assessmentPlan?.profiles || []) {
    if (p.topologyEvidence) check({ ...p.topologyEvidence, id: p.id }, "topologyEvidence", false);
    for (const c of p.controls || []) check({ ...c.evidence, id: p.id }, "control " + c.rule, false);
  }
  return { errors, verified, unverified, supporting, status: errors.length ? "invalid" : unverified ? "unverified" : verified || supporting ? "verified" : "no citations" };
}
