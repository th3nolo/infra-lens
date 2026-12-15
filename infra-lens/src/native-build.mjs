import { posix } from "node:path";

const { dirname, basename, join, extname } = posix;
const NATIVE_SOURCE = /\.(?:c|h|cc|cpp|cxx|hpp|hxx|hh|inl|s|asm|m)$/i;

// Read literal structure only. Never expand make variables or execute a recipe.
export function parseBuildFile(path, text) {
  const kconfig = basename(path) === "Kconfig";
  const declarations = [];
  const refs = [];
  const lines = text.split(/\r?\n/);
  let continued;
  for (const [index, raw] of lines.entries()) {
    const file = `${path}:${index + 1}`;
    const clean = raw.replace(/#.*$/, "").trimEnd();
    const line = clean.replace(/\\$/, "").trim();
    const add = (kind, target) => {
      const unquoted = target.replace(/^["']|["']$/g, "");
      const literal = unquoted.replace(/^\$(?:\(srctree\)|\{srctree\})\//, "");
      if (!literal || /[$%*?]/.test(literal) || posix.isAbsolute(literal)) return;
      refs.push({ kind, target: literal, file, rooted: literal !== unquoted });
    };
    if (kconfig) {
      const config = line.match(/^(?:menuconfig|config)\s+(\w+)/);
      if (config) declarations.push({ kind: "config", name: config[1], file });
      const source = line.match(/^(r?source)\s+["']?([^"'\s]+)/);
      if (source) add(source[1], source[2]);
      continue;
    }
    const assignment = !raw.startsWith("\t") && line.match(/^((?:obj|lib|subdir)-(?:[ym]|\$\(CONFIG_\w+\)))\s*[:+?]?=\s*(.*)$/);
    const include = !raw.startsWith("\t") && line.match(/^-?include\s+(.+)/);
    const target = !raw.startsWith("\t") && line.match(/^([\w./-]+)\s*:(?!=)(.*)$/);
    if (target) declarations.push({ kind: "target", name: target[1], file });
    const kind = continued || assignment?.[1] || (include && "include") || (target && "prerequisite") || (raw.startsWith("\t") && "recipe");
    const body = continued ? line : assignment?.[2] ?? include?.[1] ?? target?.[2] ?? line;
    if (kind) {
      for (const item of body.split(/\s+/)) {
        if (kind === "include" || item.endsWith("/") || item.endsWith(".o") || NATIVE_SOURCE.test(item) || kind.startsWith("subdir-")) {
          add(kind, item);
        }
      }
    }
    continued = clean.endsWith("\\") && kind;
  }
  return { path, dir: dirname(path), declarations, refs };
}

// Source owners and build-only directories share an identity. Only connect
// references that resolve within this inventory. Never probe paths from input.
export function nativeModules(sources, builds, projectName) {
  const modules = new Map();
  const sourcePaths = new Set(sources);
  const objects = new Map();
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
    if (!/\.(h|hh|hpp|hxx|inl)$/i.test(path)) objects.set(path.slice(0, -extname(path).length) + ".o", path);
  }
  for (const build of builds) {
    const mod = get(build.dir);
    mod.manifest ??= build.path;
    mod.buildFiles.push(build.path);
    for (const declaration of build.declarations) mod.declarations.push(declaration);
    const file = build.declarations[0]?.file ?? build.refs[0]?.file;
    if (file) mod.files.add(file);
  }
  for (const build of builds) {
    for (const ref of build.refs) {
      const { kind, target, rooted, file } = ref;
      const root = posix.normalize(target);
      const local = rooted ? root : join(build.dir, target);
      let dest;
      let source;
      if (kind === "source" || kind === "rsource" || kind === "include") {
        const path = kind === "source" || (kind === "include" && buildPaths.has(root)) ? root : local;
        if (buildPaths.has(path)) {
          source = path;
          dest = dirname(path);
        }
      } else if (target.endsWith("/") || kind.startsWith("subdir-")) {
        dest = local.replace(/\/$/, "");
      } else {
        source = objects.get(local) || (sourcePaths.has(local) ? local : null);
        if (source) dest = dirname(source);
      }
      const mod = modules.get(dest);
      if (!mod) {
        unresolved.push({ file, kind, target });
        continue;
      }
      mod.files.add(file);
      edges.push({ fromDir: build.dir, toDir: dest, kind, target, file, source });
    }
  }
  // An otherwise opaque include or empty Kconfig is only a node if a real
  // incoming reference, source or declaration supplies a citation.
  const cited = [...modules.values()].filter((mod) => mod.files.size);
  return { modules: cited.map((mod) => ({ ...mod, files: [...mod.files] })), edges, unresolved };
}
