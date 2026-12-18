import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const setupReader = fileURLToPath(new URL("../bin/setup-declarations.py", import.meta.url));
// This is declaration evidence, not package resolution or runtime analysis.
export const manifestPath = /(?:^|\/)(?:package\.json|composer\.json|pyproject\.toml|Cargo\.toml|Pipfile|go\.mod|requirements[^/]*\.txt|requirements\/[^/]+\.txt)$/i;
export const isSetupDeclaration = path => path === "setup.py";
export const pinPath = /(?:^|\/)\.nvmrc$|^LLAMA_CPP_VERSION$/;
const pkg = /^[\w@./+-]+$/;
const rowLines = text => text.split(/\r?\n/u);
const site = (file, line, text) => ({file, line, text});

function jsonDeclarations(path, text, emit) {
  // Decode JSON normally first; the lexical pass only obtains section/key locations.
  try { JSON.parse(text); } catch { return; }
  const rootSections = path.endsWith("composer.json")
    ? new Set(["require", "require-dev"])
    : new Set(["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "engines"]);
  const token = /"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]/gu;
  let depth = 0, section, previousKey, line = 1, offset = 0;
  const output = [], seen = new Set();
  for (const m of text.matchAll(token)) {
    const value = m[0];
    for (let j = offset; j < m.index; j++) if (text[j] === "\n") line++;
    offset = m.index;
    if (value === "{" || value === "[") {
      depth++;
      if (depth === 2) section = value === "{" && rootSections.has(previousKey) ? previousKey : null;
      continue;
    }
    if (value === "}" || value === "]") {
      if (depth === 2) section = null;
      depth--;
      previousKey = null;
      continue;
    }
    if (value === ",") { previousKey = null; continue; }
    if (value === ":" || !value.startsWith('"')) continue;
    const at = m.index + value.length;
    let cursor = at;
    while (/\s/u.test(text[cursor] || "x")) cursor++;
    if (text[cursor] !== ":") continue;
    const key = JSON.parse(value);
    if (depth === 1) {
      if (rootSections.has(key)) {
        if (seen.has(key)) return;
        seen.add(key);
      }
      previousKey = key;
    }
    if (depth !== 2 || !section || (section === "engines" && key !== "node")) continue;
    const id = section + "\0" + key;
    if (seen.has(id)) return;
    seen.add(id);
    cursor++;
    while (/\s/u.test(text[cursor] || "x")) cursor++;
    const quoted = /^"(?:\\[\s\S]|[^"\\])*"/u.exec(text.slice(cursor));
    if (!quoted || !pkg.test(key)) continue;
    const version = JSON.parse(quoted[0]);
    const direct = path.endsWith("package.json") && section !== "engines"
      ? /^(?:github:)?([\w-]+\/[\w.-]+)(?:#([^\s]+))?$/u.exec(version) : null;
    output.push({declared: direct ? version : section === "engines" ? "node" : key,
      version, kind: section === "engines" ? "version_pin" : "manifest",
      ...(section === "engines" ? {versionScheme: "node-semver"} : {}),
      ...(direct ? {directGit: {source: "npm-github-shorthand", url: "https://github.com/" + direct[1], ref: direct[2]},
        packageName: key} : {}),
      scope: section, line, valueLine: line + (text.slice(m.index, cursor).match(/\n/gu) || []).length});
  }
  for (const item of output) emit(item);
}

function pep(requirement) {
  const m = /^([a-z\d][\w.-]*)(?:\[[\w. ,-]+\])?[ \t]*(.*)$/iu.exec(requirement);
  if (!m || (m[2] && !/^(?:[<>=!~;@]|\()/u.test(m[2]))) return null;
  const git = /^@\s+(git\+[^\s;]+)(?:\s+;.*)?$/u.exec(m[2]);
  if (git) return {declared: git[1], version: m[2], packageName: m[1],
    directGit: {source: "pep508-direct", url: git[1]}};
  return {declared: m[1], version: m[2] || null};
}

function stripTomlComment(row) {
  let quote = null;
  for (let i = 0; i < row.length; i++) {
    if (quote === '"' && row[i] === "\\") i++;
    else if (quote && row[i] === quote) quote = null;
    else if (!quote && /["']/u.test(row[i])) quote = row[i];
    else if (!quote && row[i] === "#") return row.slice(0, i);
  }
  return row;
}

// Intentionally accept only unambiguous, flat inline tables for direct Git evidence.
function cargoInline(value) {
  const body = /^\{(.*)\}$/u.exec(value)?.[1];
  if (body === undefined) return null;
  const fields = new Map();
  const field = /\s*([\w-]+)\s*=\s*(?:"([^"\\]*)"|'([^']*)'|(?:true|false)|\[(?:\s*["'][\w/-]+["']\s*,?)*\])\s*(,|$)/uy;
  for (let at = 0; at < body.length;) {
    if (!body.slice(at).trim()) break;
    field.lastIndex = at;
    const m = field.exec(body);
    if (!m || fields.has(m[1])) return null;
    fields.set(m[1], m[2] ?? m[3] ?? null);
    at = field.lastIndex;
  }
  return fields;
}

function tomlDeclarations(path, rows, emit) {
  let section = "", arrayScope = null, multiline = null;
  const cargo = path.endsWith("Cargo.toml"), pip = path.endsWith("Pipfile");
  const quoted = /"((?:\\.|[^"\\])*)"|'([^']*)'/gu;
  rows.forEach((row, i) => {
    const line = i + 1;
    const code = stripTomlComment(row).trim();
    // Skip multiline string bodies, never confuse quoted examples with tables.
    if (multiline) {
      if (row.includes(multiline)) multiline = null;
      return;
    }
    const multi = /=\s*("""|''')/u.exec(code);
    if (multi) {
      if (!code.slice(multi.index + multi[0].length).includes(multi[1])) multiline = multi[1];
      return;
    }
    const table = /^\[([^\[\]]+)\]$/u.exec(code);
    if (table) { section = table[1]; arrayScope = null; return; }
    if (code.startsWith("[[")) { section = ""; arrayScope = null; return; }
    const assignment = /^["']?([\w.-]+)["']?\s*=\s*(.*)$/u.exec(code);
    if (cargo || pip || section === "tool.poetry.dependencies") {
      const accepted = cargo
        ? /^(?:(?:target\..+|workspace)\.)?(?:dev-|build-)?dependencies$/u.test(section)
        : pip ? /^(?:dev-)?packages$/u.test(section) : section === "tool.poetry.dependencies";
      if (!accepted || !assignment || (section === "tool.poetry.dependencies" && assignment[1] === "python")) return;
      const val = assignment[2];
      const literal = /^(?:"([^"]*)"|'([^']*)')$/u.exec(val);
      const objectVersion = /^\{.*?\bversion\s*=\s*["']([^"']+)["'].*\}$/u.exec(val);
      // Path/workspace/git dependencies still have a declaration site, but
      // their version is unknown unless it is explicitly written.
      if (!literal && !/^\{.*\}$/u.test(val)) return;
      const fields = cargo ? cargoInline(val) : null;
      if (fields?.has("path") && !fields.has("git")) return;
      const git = fields?.get("git");
      if (git) {
        emit({declared: git, packageName: assignment[1], version: fields.get("version") ?? null,
          directGit: {source: "cargo-git", url: git, invalid: fields.has("path"),
            branch: fields.get("branch"), tag: fields.get("tag"), rev: fields.get("rev")}, scope: section, line});
        return;
      }
      emit({declared: assignment[1], version: literal ? (literal[1] ?? literal[2]) : objectVersion?.[1] ?? null, scope: section, line});
      return;
    }
    if (!arrayScope && assignment && (
      (section === "project" && assignment[1] === "dependencies") ||
      (section === "build-system" && assignment[1] === "requires") ||
      section === "project.optional-dependencies" || section === "dependency-groups"
    ) && assignment[2].startsWith("[")) arrayScope = section + "." + assignment[1];
    if (!arrayScope) return;
    const list = assignment && assignment[2].startsWith("[") ? assignment[2].slice(1) : code;
    // Strip complete quoted members before looking for a bracket, so package
    // extras and quoted marker text do not close the array.
    const punctuation = list.replace(quoted, "");
    if (/^[\s,\]]*$/u.test(punctuation)) {
      for (const match of list.matchAll(quoted)) {
        const parsed = pep(match[1] ?? match[2]);
        if (parsed) emit({...parsed, scope: arrayScope, line});
      }
    }
    if (punctuation.includes("]")) arrayScope = null;
  });
}

function goDeclarations(rows, emit) {
  let group = "";
  const requires = [], replacements = new Map(), exclusions = new Map(), unknown = [];
  const add = (map, key, value) => {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  };
  const version = /^v[\w.+-]+$/u;
  rows.forEach((row, i) => {
    const code = row.replace(/\s+\/\/.*$/u, "").trim();
    if (/^[a-z]+\s*\($/u.test(code)) { group = code.split(/\s|\(/u)[0]; return; }
    if (code === ")") { group = ""; return; }
    const [directive, ...tokens] = group ? [group, ...code.split(/\s+/u)] : code.split(/\s+/u);
    const line = i + 1;
    const unquote = token => token?.replace(/^(["'])(.*)\1$/u, "$2");
    const declared = unquote(tokens[0]);
    if (directive === "replace" && code && !code.startsWith("//")) {
      if (!pkg.test(declared ?? "")) { unknown.push(line); return; }
      const arrow = tokens.indexOf("=>");
      const requiredVersion = version.test(tokens[1] ?? "") ? tokens[1] : null;
      const target = unquote(tokens[arrow + 1]);
      const targetVersion = tokens[arrow + 2] ?? null;
      const local = Boolean(target && /^(?:\.{1,2}(?:[\\/]|$)|[\\/]|[a-z]:[\\/])/iu.test(target));
      const valid = (arrow === 1 || arrow === 2 && requiredVersion) &&
        tokens.length === arrow + (targetVersion ? 3 : 2) &&
        (local ? target && !targetVersion : pkg.test(target ?? "") && version.test(targetVersion ?? ""));
      add(replacements, declared, {requiredVersion, target: valid ? target : null,
        version: valid ? targetVersion : null, local: Boolean(valid && local), line});
    } else if (directive === "exclude" && pkg.test(declared ?? "") && tokens.length === 2 && version.test(tokens[1])) {
      add(exclusions, declared, {version: tokens[1], line});
    } else if (directive === "require" && pkg.test(declared ?? "") && tokens.length === 2 && version.test(tokens[1])) {
      requires.push({declared, version: tokens[1], scope: "require", line});
    }
  });
  for (const req of requires) {
    const options = replacements.get(req.declared) ?? [];
    const exact = options.filter(x => x.requiredVersion === req.version);
    const selected = exact.length ? exact : options.filter(x => x.requiredVersion === null);
    const constraints = exclusions.get(req.declared) ?? [];
    const ambiguous = unknown.length > 0 || selected.length > 1;
    emit({...req, relatedLines: [...selected.map(x => x.line), ...unknown, ...constraints.map(x => x.line)],
      ...(selected.length || ambiguous ? {override: ambiguous ? {ambiguous: true} : selected[0]} : {}),
      ...(constraints.length ? {exclusions: constraints} : {})});
  }
}

export const vendorModulesPath = "vendor/modules.txt";

function vendorModules(rows, emit) {
  const headers = [], tail = new Map();
  let current;
  for (const [i, row] of rows.entries()) {
    const line = i + 1;
    const m = /^#\s+(\S+)(?:\s+(v[\w.+-]+))?(?:\s+=>\s+(.+))?\s*$/u.exec(row);
    if (m && pkg.test(m[1]) && (m[2] || m[3])) {
      const replacement = m[3] ? {declared: m[3].trim(), line} : null;
      current = m[2] ? {declared: m[1], version: m[2], line, replacement, metadata: []} : null;
      if (current) headers.push(current);
      else {
        const entries = tail.get(m[1]) ?? [];
        entries.push(replacement);
        tail.set(m[1], entries);
      }
    } else if (row.startsWith("# ")) {
      current = null;
    } else if (current && /^##\s+explicit(?:;|$)/u.test(row)) {
      current.metadata.push(line);
    }
  }
  const modulesWithVersions = new Set(headers.map(x => x.declared));
  for (const {declared, version, line, replacement, metadata} of headers) {
    const replacements = [...(replacement ? [replacement] : []), ...(tail.get(declared) ?? [])];
    emit({declared, version, line, kind: "vendored", scope: "vendor-modules-txt",
      explicit: Boolean(metadata.length), ...(replacements.length ? {vendorReplacements: replacements} : {}),
      relatedLines: [...metadata, ...replacements.map(x => x.line)]});
  }
  for (const [declared, replacements] of tail) if (!modulesWithVersions.has(declared)) {
    emit({declared, version: null, line: replacements[0].line, kind: "vendored", scope: "vendor-modules-txt",
      explicit: false, vendorReplacements: replacements, relatedLines: replacements.map(x => x.line)});
  }
}

export function readDependencyDeclarations(path, text) {
  const rows = rowLines(text), declarations = [];
  const emit = ({line, valueLine = line, relatedLines = [], kind = "manifest", ...rest}) => {
    const sites = [...new Set([line, valueLine, ...relatedLines])].map(at => site(path, at, rows[at - 1]));
    declarations.push({kind, ...rest, sites});
  };
  if (path === vendorModulesPath) vendorModules(rows, emit);
  else if (isSetupDeclaration(path)) {
    if (Buffer.byteLength(text) > 64 * 1024) return declarations;
    const result = spawnSync("python3", ["-I", "-B", setupReader], {
      input: text, cwd: tmpdir(), encoding: "utf8", timeout: 2000,
      maxBuffer: 256 * 1024, windowsHide: true, env: {PATH: process.env.PATH},
    });
    if (result.status !== 0) return declarations;
    for (const {requirement, line, scope} of JSON.parse(result.stdout)) {
      const parsed = pep(requirement);
      if (parsed && rows[line - 1]?.includes(requirement)) emit({...parsed, line, scope});
    }
  } else if (/\.json$/u.test(path)) jsonDeclarations(path, text, emit);
  else if (/(?:\.toml|Pipfile)$/u.test(path)) tomlDeclarations(path, rows, emit);
  else if (path.endsWith("go.mod")) goDeclarations(rows, emit);
  else if (pinPath.test(path)) {
    const declared = path === "LLAMA_CPP_VERSION" ? path : "node";
    const values = rows.map((row, idx) => [row.trim(), idx]).filter(([value]) => value && !value.startsWith("#"));
    if (values.length === 1 && /^[\w*.+-]+$/u.test(values[0][0])) {
      const [[version, idx]] = values;
      emit({kind: "version_pin", declared, version,
        versionScheme: declared === "node" ? "node-semver" : "upstream-revision", line: idx + 1});
    }
  } else if (manifestPath.test(path)) rows.forEach((row, i) => {
    const requirement = row.trim().replace(/\s+#.*$/u, "");
    const vcs = /^(?:(?:-e|--editable)\s+)?(git\+[^\s]+)$/u.exec(requirement);
    if (vcs) {
      emit({declared: vcs[1], version: null, directGit: {source: "pip-vcs", url: vcs[1]},
        scope: "requirements", line: i + 1});
      return;
    }
    const parsed = pep(requirement);
    if (parsed) emit({...parsed, scope: "requirements", line: i + 1});
  });
  return declarations;
}
