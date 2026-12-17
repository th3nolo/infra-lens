// Repository inventory answers "where did a signal occur?". Coverage is
// calculated separately for each observed service and listener. Never infer
// attachment by package name, import or dependency alone.
const site = (file, text, index) => ({ file, line: text.slice(0, index).split("\n").length });
const within = (prefix, path) => prefix === "/" || prefix === path || path.startsWith(prefix.replace(/\/$/, "") + "/");

function conditional(code, at) {
  const head = code.slice(Math.max(0, at - 4096), at);
  const current = head.slice(head.lastIndexOf("\n") + 1);
  if (/\b(?:if|unless|when)\s*[( ]|&&|\?/.test(current)) return true;
  if (/^\s/.test(current) && /^\s*(?:if|elif|unless)\s+.*:\s*\n\s*[^:\n]*$/.test(head.slice(head.lastIndexOf("\n", head.length - current.length - 2) + 1))) return true;
  return /\bif\s*\([^{}]*\)\s*\{[^}]*$/.test(head.slice(-4096));
}

// Only literal route names are retained. Dynamic routes stay unresolved.
// Restrict string handling to path literals so samples in comments and
// strings cannot introduce middleware. No user source is evaluated.
function registrations(file, code) {
  const instantiated = new Set([...code.matchAll(/\b([\w$]+)\s*=\s*(?:express|fastify|koa)\s*\(/g)].map(m => m[1]));
  const listeners = new Set([...code.matchAll(/\b([\w$]+)\s*\.\s*listen\s*\(/g)].map(m => m[1]));
  for (const m of code.matchAll(/\bhttps?\.createServer\s*\(\s*([\w$]+)\s*\)/g)) listeners.add(m[1]);
  // Don't credit Map.get, an HTTP client or a second app which never listens.
  const receivers = listeners.size ? new Set([...listeners].filter(name => instantiated.has(name))) : instantiated;
  const bindings = new Map();
  for (const m of code.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*rateLimit\s*\(\s*\{/g)) {
    bindings.set(m[1], { ...site(file, code, m.index), at: m.index, conditional: conditional(code, m.index) });
  }
  const routes = [], middleware = [];
  const calls = /\b([\w$]+)\s*\.\s*(use|get|post|put|patch|delete|head|options|all)\s*\(\s*(?:(["'])(\/[\w./:*-]*)\3\s*,\s*)?/g;
  for (const m of code.matchAll(calls)) {
    const [, app, method, , path] = m;
    if (!receivers.has(app)) continue;
    const start = m.index + m[0].length;
    if (method === "get" && !path && code[start] === ")") continue;
    const arg = /^([\w$]+)\s*([,()])/.exec(code.slice(start, start + 200));
    const bound = arg && bindings.get(arg[1]);
    const constructed = bound && bound.at < start && arg[2] !== "(" ? bound :
      arg && /^rateLimit\s*\(\s*\{/.test(code.slice(start, start + 100)) ? site(file, code, start) : null;
    const ref = { ...site(file, code, m.index), app, method, path: path || (method === "use" ? "/" : null) };
    if (constructed) {
      ref.attachment = { ...site(file, code, m.index), initialization: { file, line: constructed.line },
        conditional: Boolean(constructed.conditional || conditional(code, m.index)) };
    }
    if (method === "use" && ref.attachment) {
      middleware.push(ref);
    } else if (method !== "use" || path) {
      ref.attachment ||= middleware.find(x => x.app === app && path && within(x.path, path))?.attachment;
      routes.push(ref);
    }
  }
  // A route-free application still requires its own middleware. Do not let
  // a protected sibling in the same file fill in for an opaque listener.
  for (const app of receivers) {
    if (receivers.size > 1 && !routes.some(r => r.app === app)) {
      routes.push({ file, app, method: "listener", path: null,
        attachment: middleware.find(x => x.app === app && x.path === "/")?.attachment });
    }
  }
  const ports = [...code.matchAll(/\b([\w$]+)\.listen\s*\(\s*(\d+)\s*[,)]/g)]
    .filter(m => receivers.has(m[1])).map(m => m[2]);
  return { routes, middleware, multiple: listeners.size > 1, ports };
}

function proxyRoutes(file, text) {
  const links = [];
  const code = text.replace(/#[^\n]*/g, s => " ".repeat(s.length));
  for (const match of code.matchAll(/\blocation\s+(\/[\w./-]*)\s*\{([^{}]*)\}/g)) {
    const proxy = /\bproxy_pass\s+https?:\/\/([\w.-]+)(?::(\d+))?\s*;/.exec(match[2]);
    const limit = /\blimit_req\s+zone=[\w-]+[^;]*;/.exec(match[2]);
    if (proxy) {
      const offset = match.index + match[0].indexOf("{") + 1;
      const limited = Boolean(limit && !/\blimit_req_dry_run\s+on\b/.test(code));
      links.push({ ...site(file, code, offset + (limited ? limit : proxy).index), target: proxy[1], port: proxy[2],
        path: match[1], limited, proxy: site(file, code, offset + proxy.index), conditional: false });
    }
  }
  return links;
}

// Look for an initializer on a startup path. Keep citations to guards, never
// the value of a secret, option or environment variable.
function traceStartup(file, code, signal, language, server) {
  const lines = code.split("\n");
  const at = lines.slice(0, signal.line - 1).reduce((n, line) => n + line.length + 1, 0) + signal.column - 1;
  const base = { ...signal, initializes: false, conditional: false };
  const guarded = (start, end) => {
    const prefix = code.slice(start, end);
    const match = /\bif\s+[^{}\n]+\{[^}]*$/.exec(prefix);
    return match && site(file, code, start + match.index);
  };
  if (language === "Go") {
    // Only follow a literal same-file startup call from main before serving.
    const provider = /\botel\.SetTracerProvider\s*\(/.exec(code);
    if (!provider) return base;
    const functions = [...code.matchAll(/^func\s+(?:\([^()\n]+\)\s+)?(\w+)\s*\(/gm)];
    const main = functions.find(f => f[1] === "main");
    const installer = functions.filter(f => f.index < provider.index).at(-1);
    if (!main || !installer) return base;
    const end = functions.find(f => f.index > main.index)?.index ?? code.length;
    const body = code.slice(main.index, end);
    if (!server) return base;
    const servingLine = lines.slice(0, server.line - 1).reduce((n, line) => n + line.length + 1, 0);
    const position = servingLine + server.column - 1;
    if (position < main.index || position >= end) return base;
    const call = installer === main ? provider.index - main.index :
      new RegExp("(?<![\\w.])" + installer[1] + "\\s*\\(").exec(body)?.index;
    if (call == null || main.index + call >= position) return base;
    const pos = main.index + call;
    const guard = guarded(main.index, pos) || guarded(installer.index, provider.index);
    return { ...base, initializes: true, startup: site(file, code, pos), provider: site(file, code, provider.index),
      conditional: Boolean(guard), guard: guard || undefined };
  }
  if (!/^(?:Sentry\.init|sentry_sdk\.init|sentry::init|trace\.set_tracer_provider|ddtrace\.patch_all)/.test(signal.excerpt)) return base;
  let guard;
  if (language === "Python") {
    let indent = lines[signal.line - 1].search(/\S/);
    for (let i = signal.line - 2; indent > 0 && i >= 0; i--) {
      const depth = lines[i].search(/\S/);
      if (depth < 0 || depth >= indent) continue;
      if (/^\s*(?:async\s+)?(?:def|class)\b/.test(lines[i])) return base;
      if (/^\s*(?:if|elif|else|try|except)\b/.test(lines[i])) guard = { file, line: i + 1 };
      indent = depth;
    }
  } else if (/(?:\bfunction\b[^{]*|=>\s*)\{[^}]*$/.test(code.slice(0, at))) {
    return base;
  }
  return { ...base, initializes: true, conditional: Boolean(guard || conditional(code, at)), guard };
}

export function inspectEntry(file, text, language, types, local, server) {
  const sites = Object.fromEntries(Object.entries(local).filter(([, c]) => c.file));
  const gateways = types.has("nginx") ? proxyRoutes(file, text) : [];
  if (!server && !Object.keys(sites).length && !gateways.length) return null;
  const trivia = language === "Python" ? /#[^\n]*|"""[\s\S]*?"""|'[^'\n]*'|"[^"\n]*"/g :
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60/g;
  const code = text.replace(trivia, t => /^['"]\/[\w./:*-]*['"]$/.test(t) ? t : t.replace(/[^\n]/g, " "));
  if (sites.otel?.status === "configured") {
    sites.otel = traceStartup(file, code, sites.otel, language, server);
  }
  const concrete = (language === "Go" && Boolean(server)) || /\b(?:https?\.createServer|listen|ListenAndServe|FastAPI|Flask|express|serve|CreateBuilder|SpringApplication\.run)\s*\(/.test(code);
  const hooks = server && /\.[cm]?[jt]sx?$/.test(file) ? registrations(file, code) : { routes: [], middleware: [] };
  return { file, sites, gateways, server, concrete, ...hooks };
}

export function scopeControls(entries, owners, packages, nodes, fallback, primary, manifest) {
  const byDir = new Map(), gateways = [];
  const dirs = [...packages.keys()].sort((a, b) => b.length - a.length);
  for (const entry of entries) {
    gateways.push(...entry.gateways);
    const dir = owners.get(entry.file)?.dir ?? dirs.find(d => d === "." || entry.file.startsWith(d + "/")) ?? ".";
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(entry);
  }
  const groups = [...byDir].filter(([, files]) => files.some(x => x.server));
  if (!groups.length && fallback) {
    const dir = dirs.find(d => manifest && manifest.startsWith(d + "/")) ?? dirs.find(d => nodes.get(d) === primary) ?? ".";
    groups.push([dir, byDir.get(dir) || []]);
  }
  const results = [];
  for (const [dir, files] of groups) {
    const node = nodes.get(dir) || primary;
    const listeners = files.filter(f => f.server);
    const concrete = listeners.filter(x => x.concrete);
    const targets = concrete.length ? concrete : listeners.length ? listeners.slice(0, 1) : [{ file: manifest || fallback, sites: {}, routes: [], middleware: [] }];
    const name = packages.get(dir)?.name;
    // Multiple listeners in one package need a more specific mapping than a service name.
    const proxies = targets.length === 1 && name && [...packages.values()].filter(p => p.name === name).length === 1 ?
      gateways.filter(g => g.target === name) : [];
    const nonGo = files.filter(f => !f.file.endsWith(".go"));
    for (const entry of targets) {
      const subject = { component: dir, node: node?.id, entry: entry.file };
      const matched = key => {
        const candidates = key === "rateLimit" ? nonGo : files;
        return entry.sites[key] || candidates.find(f => f.sites[key]?.status === "configured")?.sites[key] ||
          candidates.find(f => f.sites[key])?.sites[key];
      };
      const otel = matched("otel");
      const rate = entry.file.endsWith(".go") ? entry.sites.rateLimit : matched("rateLimit");
      const trace = entry.concrete && entry.sites.otel?.initializes;
      const mapped = entry.multiple ? [] : proxies.filter(g => !g.port || !entry.ports?.length || entry.ports.includes(g.port))
        .sort((a, b) => b.path.length - a.path.length);
      const routes = entry.routes.map(route => {
        const match = route.path && mapped.find(g => within(g.path, route.path));
        const limited = match?.limited && !mapped.some(g => g.path === match.path && !g.limited);
        const via = route.attachment || (limited ? match : null);
        return { ...route, attachment: via, status: !via ? "unknown" : via.conditional ? "conditional" : "attached" };
      });
      const global = entry.middleware.find(m => m.path === "/" && !m.attachment.conditional);
      const linked = global?.attachment || (mapped.every(g => g.limited) && mapped.find(g => g.path === "/")) || undefined;
      const complete = routes.length ? routes.every(r => r.status === "attached") : Boolean(linked);
      const partial = routes.some(r => r.status === "attached");
      const gated = routes.some(r => r.status === "conditional") || entry.middleware.some(m => m.attachment.conditional);
      results.push({
        subject, sourceCount: packages.get(dir)?.owned || 0, routes,
        entrySignal: entry.server ? { file: entry.server.file, line: entry.server.line } : undefined,
        rateLimit: { status: complete ? "attached" : partial ? "partial" : gated ? "conditional" : "unknown",
          signal: rate, attachment: linked, middleware: entry.middleware },
        otel: { status: trace ? (otel.conditional ? "conditional" : "attached") : "unknown", signal: otel },
      });
    }
  }
  return results;
}
