import { posix } from "node:path";

const { dirname, basename, join, extname } = posix;
const NATIVE_SOURCE = /\.(?:c|h|cc|cpp|cxx|hpp|hxx|hh|inl|s|asm|m)$/i;

// Collapse escaped newlines before classifying a rule. The start offsets
// let us cite each literal where it actually occurred in the physical file.
function* logicalLines(text) {
  let line = "";
  let starts = [];
  const lines = text.split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    starts.push({ offset: line.length, number: index + 1 });
    let end = raw.length;
    while (end && raw[end - 1] === "\\") end--;
    const continued = (raw.length - end) % 2 === 1;
    line += continued ? raw.slice(0, -1) + " " : raw;
    if (continued && index + 1 < lines.length) continue;
    const clean = line.replace(/#.*$/, "").trimEnd();
    if (clean) yield { line: clean, starts };
    line = "";
    starts = [];
  }
}

const ASSIGNMENT = /^\s*(?:(?:override|export|private)\s+)*([\w./$(){}+-]+?)\s*(:::=|[:+?!]?=)\s*/;
const GROUP = /^([\w./-]+)-(?:objs|[ym]|\$\(CONFIG_\w+\))$/;
const FLAGS = /(?:^|[-_])(?:host)?(?:cc|c|cxx|cpp|as|ld|rust)?(?:flags|opts|options)(?:$|[-_])/i;
const GROUP_FLAGS = /^(?:subdir-|KBUILD_|USER_|host)?(?:cc|c|cxx|cpp|as|ld|rust)?(?:flags|opts|options)$/i;
const SOURCE_LIST = /^(?:srcs?|sources?)[_-]|(?:objs?|objects?|srcs?|sources?)$|(?:^|[-_])(?:headers?|definitions?)$/i;
const PREFIX_OBJECT = /^\$(?:\(([\w]+)\)|\{([\w]+)\})\/([\w./+-]+\.o)$/;
const RELATIVE_PATH = /^[\w.+-]+(?:\/[\w.+-]+)*\/?$/;
const KBUILD = /^(?:obj|lib|subdir)-(?:[ym]|\$\(CONFIG_\w+\))$/;

// A Make expansion can span words. Keep it together so an argument to
// $(if ...) cannot become an unconditional literal object.
function* words(line, offset) {
  const ends = [];
  let start = offset;
  for (let i = offset; i <= line.length; i++) {
    const c = line[i];
    if (i === line.length || (!ends.length && /\s/.test(c))) {
      if (i > start) yield { value: line.slice(start, i), index: start };
      start = i + 1;
    } else if ((c === "(" || c === "{") && (line[i - 1] === "$" || ends.length)) {
      ends.push(c === "(" ? ")" : "}");
    } else if (ends.length && ends[ends.length - 1] === c) {
      ends.pop();
    }
  }
}

function literalReference(kind, item, file) {
  const unquoted = item.replace(/^["']|["']$/g, "");
  const literal = unquoted.replace(/^\$(?:\(srctree\)|\{srctree\})\//, "");
  if (!literal || /[$%*?]/.test(literal) || literal.startsWith("-") || posix.isAbsolute(literal)) return null;
  return { kind, target: literal, file, rooted: literal !== unquoted };
}

// Parse literal structure only. Never evaluate expressions or run recipes.
export function parseBuildFile(path, text) {
  const kconfig = /^Kconfig(?:[._-]|$)/.test(basename(path));
  const declarations = [];
  const refs = [];
  const variableObjects = [];
  const directoryDefaults = new Map();
  const assigned = new Set();
  let inRule = false;
  let depth = 0;
  let includeCount = 0;
  let opaqueBindings = false;
  for (const { line, starts } of logicalLines(text)) {
    const file = `${path}:${starts[0].number}`;
    let physical = 0;
    const citation = (offset) => {
      while (starts[physical + 1]?.offset <= offset) physical++;
      return `${path}:${starts[physical].number}`;
    };
    if (kconfig) {
      const config = line.match(/^\s*(?:menuconfig|config)\s+(\w+)/);
      if (config) declarations.push({ kind: "config", name: config[1], file });
      const source = line.match(/^\s*(r?source)\s+["']?([^"'\s]+)/);
      if (source) {
        const ref = literalReference(source[1], source[2], citation(source[0].length - source[2].length));
        if (ref) refs.push(ref);
      }
      continue;
    }

    let kind, variable, object;
    let offset = 0;
    const assignment = line.match(ASSIGNMENT);
    const include = line.match(/^\s*(?:-?include|sinclude)\s+/);
    const target = line.match(/^\s*([\w./-]+)\s*:(?!=)\s*/);
    if (inRule && line.startsWith("\t")) {
      kind = "recipe";
    } else if (assignment) {
      inRule = false;
      const [, key, operator] = assignment;
      if (/^\w+$/.test(key)) {
        const value = line.slice(assignment[0].length);
        if (assigned.has(key) || depth || operator !== "?=" || !RELATIVE_PATH.test(value)) directoryDefaults.delete(key);
        else directoryDefaults.set(key, { value, file, line: starts[0].number });
        assigned.add(key);
      }
      offset = assignment[0].length;
      if (KBUILD.test(key)) {
        kind = key;
      } else {
        // Object lists have arbitrary names (CORE_O, BASICS, ...). Preserve
        // the name as evidence. Option lists are not build dependencies.
        const group = key.match(GROUP);
        const hasObjects = /\.o(?:\s|$)/.test(line.slice(offset));
        // A module can be named net-options or src-driver. A real object
        // group takes precedence over naming hints for ordinary variables.
        if (group && hasObjects && !GROUP_FLAGS.test(group[1])) {
          kind = "component";
          object = group[1] + ".o";
        } else if (!FLAGS.test(key) && (SOURCE_LIST.test(key) || hasObjects)) {
          kind = "assignment";
        } else continue;
        variable = key;
      }
    } else if (include) {
      inRule = false;
      kind = "include";
      offset = include[0].length;
      includeCount += Math.max(1, [...words(line, offset)].length);
    } else if (target) {
      offset = target[0].length;
      if (ASSIGNMENT.test(line.slice(offset))) {
        inRule = false;
        continue;
      }
      inRule = true;
      kind = "prerequisite";
      declarations.push({ kind: "target", name: target[1], file });
    } else if (/^\s*(?:ifeq|ifneq|ifdef|ifndef)\b/.test(line)) {
      depth++;
      continue;
    } else if (/^\s*endif\b/.test(line)) {
      depth = Math.max(0, depth - 1);
      continue;
    } else if (/^\s*else\b/.test(line)) {
      continue;
    } else if (/^\s*(?:(?:override|export|private)\s+)*(?:define|undefine)\b/.test(line)) {
      opaqueBindings = true;
      continue;
    } else {
      // A dynamic target can introduce a recipe but is not a literal node.
      inRule = /^[^\t#][^=]*:(?!=)/.test(line);
      continue;
    }

    let declared = false;
    for (const token of words(line, offset)) {
      const ref = literalReference(kind, token.value, citation(token.index));
      if (!ref) {
        const prefix = (object || KBUILD.test(kind)) && token.value.match(PREFIX_OBJECT);
        if (prefix) variableObjects.push({
          kind, file: citation(token.index), line: starts[0].number, variable, object,
          target: token.value, prefix: prefix[1] || prefix[2], suffix: prefix[3],
        });
        continue;
      }
      if (kind === "include" && !depth && /^\s*include\b/.test(line)) ref.direct = true;
      const { target } = ref;
      if (kind === "assignment" && !SOURCE_LIST.test(variable) && !target.endsWith(".o")) continue;
      if (kind !== "include" && !kind.startsWith("subdir-") &&
          !target.endsWith(".o") && !target.endsWith("/") && !NATIVE_SOURCE.test(target)) continue;
      if (variable) ref.variable = variable;
      if (object && target.endsWith(".o")) {
        if (!declared) declarations.push({ kind: "object", name: object, variable, file });
        declared = true;
        ref.object = object;
      } else if (object) {
        if (!SOURCE_LIST.test(variable) || !NATIVE_SOURCE.test(target)) continue;
        ref.kind = "assignment";
      }
      refs.push(ref);
    }
  }
  return { path, dir: dirname(path), declarations, refs, variableObjects, directoryDefaults, assigned, includeCount, opaqueBindings };
}

// Source owners and build-only directories share an identity. Only connect
// references that resolve within this inventory. Never probe paths from input.
export function nativeModules(sources, builds, projectName) {
  const modules = new Map();
  const sourcePaths = new Set(sources);
  const objects = new Map();
  const ambiguousObjects = new Set();
  const composites = new Map();
  const buildPaths = new Set(builds.map((b) => b.path));
  const edges = [];
  const unresolved = [];
  const get = (dir) => {
    if (!modules.has(dir)) {
      modules.set(dir, {
        dir, name: dir === "." ? projectName : dir, files: new Set(), buildFiles: [], declarations: [],
        sourceCount: 0, native: true,
      });
    }
    return modules.get(dir);
  };
  for (const path of sources) {
    const mod = get(dirname(path));
    mod.sourceCount++;
    if (!mod.files.size) mod.files.add(path);
    if (!/\.(h|hh|hpp|hxx|inl)$/i.test(path)) {
      const object = path.slice(0, -extname(path).length) + ".o";
      if (objects.has(object)) ambiguousObjects.add(object);
      objects.set(object, path);
    }
  }
  for (const build of builds) {
    const mod = get(build.dir);
    mod.manifest ??= build.path;
    mod.buildFiles.push(build.path);
    for (const declaration of build.declarations) {
      mod.declarations.push(declaration);
      if (declaration.kind !== "object") continue;
      const key = join(build.dir, declaration.name);
      if (!composites.has(key)) composites.set(key, { dir: build.dir, files: [] });
      composites.get(key).files.push(declaration.file);
    }
    const file = build.declarations[0]?.file ?? build.refs[0]?.file;
    if (file) mod.files.add(file);
  }
  for (const build of builds) {
    for (const ref of build.refs) {
      const { kind, target, rooted, file, variable, object } = ref;
      const root = posix.normalize(target);
      const local = rooted ? root : join(build.dir, target);
      let dest;
      let source;
      let definitions;
      if (kind === "source" || kind === "rsource" || kind === "include") {
        const path = kind === "source" || (kind === "include" && buildPaths.has(root)) ? root : local;
        if (buildPaths.has(path)) {
          source = path;
          dest = dirname(path);
        }
      } else if (target.endsWith("/") || kind.startsWith("subdir-")) {
        dest = local.replace(/\/$/, "");
      } else if (composites.has(local)) {
        const group = composites.get(local);
        definitions = group.files;
        dest = modules.has(dirname(local)) ? dirname(local) : group.dir;
      } else {
        source = objects.get(local) || (sourcePaths.has(local) ? local : null);
        if (source) dest = dirname(source);
      }
      const mod = modules.get(dest);
      if (!mod) {
        unresolved.push({ file, kind, target, variable, object });
        continue;
      }
      mod.files.add(file);
      edges.push({ fromDir: build.dir, toDir: dest, kind, target, file, source, variable, object, definitions });
    }
  }
  // Support a narrow Kbuild pattern, not Make evaluation: a direct
  // srctree include contributes object references relative to the includer.
  // Report the checked-in ?= default, not the path selected by a live build.
  const fragments = new Map(builds.filter(b => b.variableObjects.length).map(b => [b.path, b]));
  const contexts = new Map();
  for (const build of builds) {
    if (build.includeCount !== 1 || build.opaqueBindings) continue;
    const includes = build.refs.filter(r => r.kind === "include");
    if (includes.length !== 1) continue;
    const [ref] = includes;
    if (!ref.rooted || !ref.direct) continue;
    const fragment = fragments.get(posix.normalize(ref.target));
    if (!fragment || fragment === build || fragment.includeCount || fragment.opaqueBindings) continue;
    if (!contexts.has(fragment.path)) contexts.set(fragment.path, []);
    contexts.get(fragment.path).push({ build, include: ref.file });
  }
  for (const fragment of fragments.values()) {
    for (const { kind, target, file, line, variable, object, prefix, suffix } of fragment.variableObjects) {
      const binding = fragment.directoryDefaults.get(prefix);
      let resolved = false;
      if (binding && binding.line < line) {
        for (const { build, include } of contexts.get(fragment.path) || []) {
          if (build.assigned.has(prefix)) continue;
          const local = join(build.dir, binding.value, suffix);
          const source = !local.startsWith("../") && !ambiguousObjects.has(local) && objects.get(local);
          if (!source) continue;
          const dest = dirname(source);
          modules.get(dest).files.add(file);
          edges.push({ fromDir: build.dir, toDir: dest, kind, target, file, source, variable, object,
            definitions: [include, binding.file], buildResolution: "declared-default" });
          resolved = true;
        }
      }
      if (!resolved) unresolved.push({ file, kind, target, variable, object });
    }
  }
  // An otherwise opaque include or empty Kconfig is only a node if a real
  // incoming reference, source or declaration supplies a citation.
  const cited = [...modules.values()].filter((mod) => mod.files.size);
  return { modules: cited.map((mod) => ({ ...mod, files: [...mod.files] })), edges, unresolved };
}
