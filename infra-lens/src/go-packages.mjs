import { posix } from "node:path";

const { basename, dirname, join } = posix;
const BY_PATH = (a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line;
const MAX_DIRECT_PACKAGES = 40;

// Tokenize declarations without treating commented examples, raw strings or
// cgo preambles as Go source. Keep citations rather than the body of a file.
const tokens = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|`[^`]*(?:`|$)|"(?:\\[^\n]|[^"\\\n])*(?:"|$)|'(?:\\[^\n]|[^'\\\n])*(?:'|$)|[\p{L}_][\p{L}\p{Nd}_]*|\S/gu;
const registration = /^(Handle(?:Func)?|RegisterService|Register[\w]*Server)$/;

// Record a command site without asserting that any particular workflow
// subcommand reaches it. Keep comments and quoted examples out of the match.
export function goImageCommand(info, text) {
  const dep = info.imports.find(i => i.path === "os/exec" && !["_", "."].includes(i.alias));
  if (!dep || info.name !== "main" || !text.includes("docker")) return null;
  const recent = [];
  const receiver = dep.alias || "exec";
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith("//") || token.startsWith("/*")) continue;
    recent.push([token, match.index]);
    if (recent.length > 10) recent.shift();
    if (token !== '"build"') continue;
    for (const length of [7, 9]) {
      const args = recent.slice(-length);
      if (args[0][0] !== receiver) continue;
      const expression = args.slice(1).map(a => a[0]).join("");
      if (expression === '.Command("docker","build"' || expression === '.Command("docker","buildx","build"') {
        return { file: info.file, line: text.slice(0, args[0][1]).split("\n").length };
      }
    }
  }
  return null;
}

export function goSource(file, text) {
  const imports = [];
  let line = 1, next = text.indexOf("\n");
  let declaration, group = false, importing = false, body = false;
  const recent = [], muxes = new Set();
  let previous, before, call, httpName;
  for (const token of text.matchAll(tokens)) {
    const word = token[0];
    if (word.startsWith("//") || word.startsWith("/*")) continue;
    while (next >= 0 && next < token.index) {
      next = text.indexOf("\n", next + 1);
      line++;
    }
    if (!declaration) {
      if (previous === "package" && /^[\p{L}_]/u.test(word)) {
        declaration = { file, line, name: word };
      } else if (word !== "package") return null;
    } else if (body) {
      if (word === "(" && call) return { ...declaration, imports, handler: call };
      call = null;
      // A net/http import by itself says nothing about a call such as
      // metrics.Handle(x). Keep local receivers tied to a ServeMux site.
      if (word === "func") muxes.clear();
      if (httpName && previous === "." && before === httpName) {
        const op = recent.at(-3);
        if (word === "NewServeMux" && op === "=") muxes.add(recent.at(recent.at(-4) === ":" ? -5 : -4));
        if (word === "ServeMux") muxes.add(recent.at(op === "*" ? -4 : -3));
      }
      if (registration.test(word) && previous !== "func") {
        const http = word.startsWith("Handle") && httpName && (previous === "."
          ? before === httpName || muxes.has(before)
          : httpName === ".");
        const grpc = word.startsWith("Register") && (word === "RegisterService"
          ? previous === "." && imports.some(i => i.path === "google.golang.org/grpc")
          : previous === "." && imports.some(i => (i.alias || basename(i.path)) === before));
        if (http || grpc) call = { file, line, detail: (http ? "HTTP" : "gRPC") + " registration via " + word };
      }
      recent.push(word);
      if (recent.length > 5) recent.shift();
    } else if (word === "import") {
      importing = true;
    } else if (importing && word === "(") {
      group = true;
    } else if (importing && word === ")") {
      group = importing = false;
    } else if (importing && (word.startsWith('"') || word.startsWith("`"))) {
      // An alias (including dot or blank) changes binding but not the edge.
      const alias = /^(?:\.|[\p{L}_][\p{L}\p{Nd}_]*)$/u.test(previous) && previous !== "import" ? previous : "";
      let path;
      try { path = word.startsWith("`") ? word.slice(1, -1) : JSON.parse(word); }
      catch { /* An unsupported escape cannot establish a package edge. */ }
      if (path && !/[\s\\]/.test(path)) imports.push({ file, line, path, alias });
      importing = group;
    } else if (/^(?:const|func|type|var)$/.test(word)) {
      if (!/\b(?:Handle(?:Func)?|RegisterService|Register\w*Server)\b/.test(text)) break;
      const http = imports.find(i => i.path === "net/http" && i.alias !== "_");
      if (http) httpName = http.alias || "http";
      body = true;
    }
    before = previous;
    previous = word;
  }
  return declaration ? { ...declaration, imports } : null;
}

function roleFor(files) {
  const { file, line, name } = files[0];
  const declared = { file, line, detail: "package " + name };
  if (name === "main") return { role: "command", evidence: declared };
  const handler = files.find(f => f.handler)?.handler;
  if (handler) return { role: "handler", evidence: handler };
  const storage = /^(?:store|storage|db|kv|database|datastore|[a-z]\w*db)$/i;
  if (storage.test(name)) return { role: "storage", evidence: declared };
  for (const f of files) {
    const dep = f.imports.find(i => i.path === "database/sql" || storage.test(basename(i.path)));
    if (dep) return { role: "storage", evidence: { file: dep.file, line: dep.line, detail: "import " + dep.path } };
  }
  return { role: "library", evidence: declared };
}

// A module supplies the import prefix, never a substitute for a package.
// Resolve only exact import paths with a single on-disk owner.
export function goPackages(sources, manifests) {
  const modules = new Map(manifests.filter(m => m.ecosystem === "go").map(m => [m.dir, m]));
  const dirs = new Map(), byImport = new Map(), packages = new Map(), imports = [];
  for (const source of sources.sort(BY_PATH)) {
    const dir = dirname(source.file);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push(source);
  }
  for (const [dir, files] of dirs) {
    let root = dir;
    while (root !== "." && !modules.has(root)) root = dirname(root);
    const mod = modules.get(root);
    const relative = posix.relative(root, dir);
    const importPath = mod?.main ? [mod.main, relative].filter(Boolean).join("/") : undefined;
    // A directory can also contain generation helpers with package main.
    // Use the prevalent declaration for its label. Do not execute build tags.
    const counts = new Map();
    for (const f of files) counts.set(f.name, (counts.get(f.name) || 0) + 1);
    const name = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const role = roleFor(files.filter(f => f.name === name));
    const go = { name, module: mod?.main, moduleDir: root, importPath, ...role };
    packages.set(dir, {
      dir, name: relative || mod?.name || name, files: files.map(f => f.file), manifest: mod?.manifestFile, go,
    });
    if (importPath) byImport.set(importPath, byImport.has(importPath) ? null : dir);
  }
  for (const [fromDir, files] of dirs) {
    const outgoing = new Map();
    for (const f of files) {
      for (const { path, file, line } of f.imports) {
        const toDir = byImport.get(path);
        if (!toDir || toDir === fromDir) continue;
        if (!outgoing.has(toDir)) {
          outgoing.set(toDir, { fromDir, toDir, kind: "go-import", target: path, file: `${file}:${line}`, sites: [] });
        }
        outgoing.get(toDir).sites.push({ file, line });
      }
    }
    imports.push(...outgoing.values());
  }
  return { packages, imports };
}

const roleLabels = { command: "Command entry point", handler: "Handler", storage: "Storage", library: "Library package" };

export function describeGo(pkg) {
  const { go } = pkg;
  if (go.role === "group") {
    return {
      go, role: "Go package group", tech: "Go", sub: `${go.count} Go packages`, badge: "Open packages",
      notes: `${pkg.dir} groups ${go.count} Go packages by first path segment. Open this node to see packages and their local imports.`,
    };
  }
  const { file, line, detail } = go.evidence;
  const vendorNote = go.vendored?.length ? " · Vendored source under " + go.vendored.join(", ") : "";
  return {
    go, tech: "Go", role: roleLabels[go.role], badge: "Go package", sub: roleLabels[go.role],
    notes: `${go.importPath || pkg.dir} · ${detail} at ${file}:${line}${vendorNote}`,
  };
}

// The evidence retains every package-to-package edge. Only the L2 projection
// collapses parallel edges. Each L3 link still points at its original source.
export function projectGo(inventory, graph, serverDir) {
  const modules = new Map();
  for (const pkg of inventory) {
    if (!pkg.go) continue;
    if (!modules.has(pkg.go.moduleDir)) modules.set(pkg.go.moduleDir, []);
    modules.get(pkg.go.moduleDir).push(pkg);
  }
  const groups = new Map(), byDir = new Map(), details = new Map();
  for (const [root, members] of modules) {
    if (members.length <= MAX_DIRECT_PACKAGES) {
      const parent = members.find(p => p.dir === serverDir) || members.find(p => p.go.role === "command") || members[0];
      details.set(parent.dir, members);
      continue;
    }
    for (const pkg of members) {
      if (pkg.dir === root) continue;
      const first = join(root, posix.relative(root, pkg.dir).split("/")[0]);
      if (!groups.has(first)) groups.set(first, []);
      groups.get(first).push(pkg);
    }
  }
  const occupied = new Set(inventory.filter(p => !p.go).map(p => p.dir));
  for (const [dir, members] of groups) {
    if (occupied.has(dir) || members.some(p => p.odoo) || (members.length === 1 && members[0].dir === dir)) continue;
    const group = {
      dir, manifest: members[0].manifest, name: basename(dir), files: members.flatMap(p => p.files),
      go: { role: "group", module: members[0].go.module, count: members.length },
    };
    details.set(dir, members);
    for (const pkg of members) byDir.set(pkg.dir, group);
  }
  const representative = dir => byDir.get(dir)?.dir || dir;
  const entries = [...new Set(inventory.map(p => byDir.get(p.dir) || p))];
  const links = new Map();
  for (const edge of graph.imports) {
    const fromDir = representative(edge.fromDir), toDir = representative(edge.toDir);
    if (fromDir === toDir) continue;
    const key = fromDir + "\0" + toDir;
    if (links.has(key)) {
      const grouped = links.get(key);
      grouped.importCount++;
      grouped.sites.push(...edge.sites);
    } else {
      links.set(key, { ...edge, fromDir, toDir, sites: [...edge.sites], importCount: 1 });
    }
  }
  const packageCount = graph.packages.size;
  const importCount = graph.imports.length;
  const visible = entries.filter(p => p.go).length;
  const summary = `${packageCount} Go packages (one per product directory declaring a package), ${importCount} distinct local imports. ` +
    `L2 shows ${visible} Go nodes. Modules above ${MAX_DIRECT_PACKAGES} packages group by first path segment. ` +
    "The inventory in project.repos maps Go packages 1:1. Import sites are in evidence.go.imports.";
  return {
    entries, details, representative, edges: [...links.values()], summary,
    evidence: { packageCount, importCount, visible, imports: graph.imports },
  };
}

// Record only simple file and suffix patterns from real line directives.
// A quoted example, commented-out block or arbitrary glob is not evidence.
export function recordEmbeddedAssets(patterns, file, text) {
  if (!text.includes("//go:embed") || !goSource(file, text)?.imports.some(i => i.path === "embed")) return;
  for (const token of text.matchAll(tokens)) {
    const directive = /^\/\/go:embed[ \t]+(.+)/.exec(token[0]);
    if (!directive || text.slice(text.lastIndexOf("\n", token.index) + 1, token.index).trim()) continue;
    for (const part of directive[1].matchAll(/"([^"]*)"|`([^`]*)`|(\S+)/g)) {
      const path = part[1] ?? part[2] ?? part[3];
      if (!/^(?:[\w.-]+\/)*\*?[\w.-]+$/.test(path) || path.split("/").some(x => x === ".." || x === ".")) continue;
      patterns.add(join(dirname(file), path));
    }
  }
}
