// A small, deliberately local Go recognizer. Nothing in a repository is loaded
// or executed. Literal values are used for imports and diagnostics only.
const TOKENS = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\x60[^\x60]*(?:\x60|$)|"(?:\\[^\n]|[^"\\\n])*"?|'(?:\\[^\n]|[^'\\\n])*'?|[\p{L}_][\p{L}\p{N}_]*|:=|==|[^\s]/gu;
const IDENTIFIER = /^[\p{L}_][\p{L}\p{N}_]*$/u;

function tokenize(text) {
  const tokens = [], stack = [];
  let line = 1, start = 0, next = text.indexOf("\n");
  for (const match of text.matchAll(TOKENS)) {
    const raw = match[0];
    if (raw.startsWith("//") || raw.startsWith("/*")) continue;
    while (next >= 0 && next < match.index) {
      line++;
      start = next + 1;
      next = text.indexOf("\n", start);
    }
    const quoted = /^(?:["']|\x60)/.test(raw);
    const token = { value: quoted ? "" : raw, line, column: match.index - start + 1 };
    if (quoted) token.literal = raw.slice(1, -1);
    if ("({[".includes(raw)) stack.push(tokens.length);
    if (")}]".includes(raw) && stack.length) {
      token.pair = stack.pop();
      tokens[token.pair].pair = tokens.length;
    }
    tokens.push(token);
  }
  return tokens;
}

function importsOf(tokens) {
  const imports = new Map();
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].value !== "import") continue;
    const group = tokens[i + 1]?.value === "(";
    const end = group ? tokens[++i].pair : i + 3;
    while (++i < end && i < tokens.length) {
      if (tokens[i].value === ";") continue;
      const alias = tokens[i].literal == null ? tokens[i++].value : undefined;
      const path = tokens[i]?.literal;
      if (!path) break;
      const pkg = path.replace(/\/v\d+$/, "");
      const name = alias || pkg.split("/").at(-1);
      // A blank or dot import is evidence of a dependency, never of a
      // particular qualified call. Multiple such imports can coexist.
      const key = name === "_" || name === "." ? Symbol() : name;
      imports.set(key, { pkg, line: tokens[i].line, column: tokens[i].column });
      if (!group) break;
    }
  }
  return imports;
}

const STORES = new Map([
  ["github.com/syndtr/goleveldb/leveldb", "LevelDB"],
  ["github.com/cockroachdb/pebble", "Pebble"],
  ["go.etcd.io/bbolt", "bbolt"],
  ["github.com/boltdb/bolt", "BoltDB"],
  ["github.com/dgraph-io/badger", "Badger"],
]);

const RATE_PACKAGES = new Map([
  ["golang.org/x/time/rate", ["NewLimiter"]],
  ["go.uber.org/ratelimit", ["New"]],
  ["github.com/didip/tollbooth", ["NewLimiter", "LimitFuncHandler", "LimitHandler"]],
]);

const CONSTRUCTORS = new Map([
  ["google.golang.org/grpc.NewServer", "gRPC"],
  ["github.com/gin-gonic/gin.Default", "HTTP"],
  ["github.com/gin-gonic/gin.New", "HTTP"],
  ["github.com/labstack/echo.New", "HTTP"],
  ["github.com/gofiber/fiber.New", "HTTP"],
]);

const HTTP_SERVE = /^(?:ListenAndServe|Serve)(?:TLS)?$/;
function startsServer(server, method) {
  if (server.protocol === "gRPC") return method === "Serve";
  if (server.pkg === "github.com/gin-gonic/gin") return ["Run", "RunTLS", "RunListener", "RunUnix"].includes(method);
  if (server.pkg === "github.com/labstack/echo") return ["Start", "StartTLS", "StartServer"].includes(method);
  if (server.pkg === "github.com/gofiber/fiber") return ["Listen", "ListenTLS", "Listener"].includes(method);
  return HTTP_SERVE.test(method);
}

function receiver(tokens, end) {
  let start = end;
  while (start >= 2 && tokens[start - 1].value === "." && IDENTIFIER.test(tokens[start - 2].value)) start -= 2;
  return tokens.slice(start, end + 1).map(t => t.value).join("");
}

function diagnostic(value) {
  if (/pprof|profiling|debug|:6060\b/i.test(value)) return "debug";
  if (/metrics|promhttp/i.test(value)) return "metrics";
  if (/admin/i.test(value)) return "administrative";
}

// Use the enclosing function and guards, not every string or import in
// the file. An API may expose diagnostics alongside normal requests.
function blockRole(tokens, brace) {
  for (let i = brace - 1; i >= 0 && i >= brace - 50; i--) {
    const name = tokens[i].value;
    if (name === "}" || name === "{" || name === ";") break;
    if (name === "if") {
      return diagnostic(tokens.slice(i + 1, brace).map(t => t.literal || t.value).join(" "));
    }
    if (name === "func") {
      const first = tokens[i + 1];
      const method = first?.value === "(" ? tokens[first.pair + 1] : first;
      return diagnostic(method?.value);
    }
  }
}

function inspectCalls(file, tokens, imports, listeners, recordControl) {
  const value = i => tokens[i]?.value;
  const pkg = name => imports.get(name)?.pkg ?? (name === "http" ? "net/http" : name === "grpc" ? "google.golang.org/grpc" : "");
  const pprof = [...imports.values()].some(i => i.pkg === "net/http/pprof");
  const pathRole = diagnostic(file.split("/").find(p => /^(?:metrics|pprof|debug|admin)(?:\.go)?$/i.test(p)));
  let defaultAppHandler = false;
  const wrappers = new Set();
  const scopes = [{ bindings: new Map() }];
  const lookup = name => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].bindings.has(name)) return scopes[i].bindings.get(name);
  };
  const add = (i, protocol, owner, role, init) => {
    const auxiliary = role || scopes.at(-1).role || diagnostic(owner) || pathRole;
    listeners.push({
      file, line: tokens[i].line, column: tokens[i].column, protocol, role: auxiliary || "application",
      ...(init ? { [init.declared ? "declaration" : "construction"]: { file, line: init.line },
        binding: owner.includes(".") ? "field" : "local" } : {}),
    });
  };
  for (let i = 0; i < tokens.length; i++) {
    const word = value(i);
    if (word === "{") {
      const wrapper = tokens[i].wrapper;
      const bindings = new Map();
      if (wrapper) bindings.set(wrapper.name, { line: wrapper.line, protocol: "HTTP", declared: true });
      scopes.push({ bindings, role: blockRole(tokens, i) || scopes.at(-1).role });
      continue;
    }
    if (word === "}") {
      if (scopes.length > 1) scopes.pop();
      continue;
    }
    if (word === "type" && value(i + 2) === "struct" && value(i + 3) === "{") {
      // A method on a type embedding http.Server can call the promoted Serve.
      const stop = tokens[i + 3].pair;
      for (let j = i + 4; j < stop; j++) {
        if (pkg(value(j)) === "net/http" && value(j + 1) === "." && value(j + 2) === "Server" &&
            (j === i + 4 || value(j - 1) === ";" || tokens[j - 1].line < tokens[j].line)) wrappers.add(value(i + 1));
      }
    }
    if (word === "func" && value(i + 1) === "(") {
      const end = tokens[i + 1].pair;
      const type = value(end - 1);
      if (wrappers.has(type) && value(end + 2) === "(") {
        const body = tokens[end + 2].pair;
        for (let k = body + 1; k < body + 40 && k < tokens.length; k++) {
          if (value(k) === "{") { tokens[k].wrapper = { name: value(i + 2), line: tokens[i].line }; break; }
        }
      }
    }
    if (word === "var" && IDENTIFIER.test(value(i + 1))) {
      // The constructor may be inside a conditional while Serve is outside it.
      // Cite the type declaration without guessing which branch was taken.
      const j = value(i + 2) === "*" ? i + 3 : i + 2;
      if (value(j + 1) === "." && value(j + 2) === "Server") {
        const type = pkg(value(j));
        if (type === "net/http" || type === "google.golang.org/grpc") {
          scopes.at(-1).bindings.set(value(i + 1), { declared: true, line: tokens[i].line,
            protocol: type === "net/http" ? "HTTP" : "gRPC" });
        }
      }
    }
    if (word === ":=" && IDENTIFIER.test(value(i - 1))) {
      // Shadow an outer binding even if the new value is not a server.
      const alias = lookup(value(i + 1));
      const simple = alias && (value(i + 2) === ";" || tokens[i + 2]?.line !== tokens[i + 1].line);
      scopes.at(-1).bindings.set(value(i - 1), simple ? { ...alias, role: alias.role || diagnostic(value(i + 1)) } : null);
    }
    if (value(i + 1) !== "." || !IDENTIFIER.test(word)) continue;
    const method = value(i + 2);
    const local = value(i - 1) === "." || lookup(word) !== undefined;
    const packageName = local ? "" : pkg(word);
    const call = value(i + 3) === "(";
    const end = tokens[i + 3]?.pair;
    if (!end) continue;
    if (call) recordControl(tokens[i], packageName, method);
    const first = tokens[i + 4];
    const role = diagnostic(first?.literal ?? first?.value);
    if (packageName === "net/http" && call && ["Handle", "HandleFunc"].includes(method) && first.literal && !role) {
      defaultAppHandler = true;
    }
    const httpStruct = packageName === "net/http" && method === "Server" && value(i + 3) === "{";
    const protocol = httpStruct ? "HTTP" : call && CONSTRUCTORS.get(packageName + "." + method);
    if (protocol) {
      const eq = value(i - 1) === "&" ? i - 2 : i - 1;
      const init = { protocol, line: tokens[i].line, pkg: packageName };
      if (httpStruct) for (let j = i + 4; j < end; j++) {
        if (["Addr", "Handler"].includes(value(j)) && value(j + 1) === ":") {
          init.role ||= diagnostic(tokens[j + 2]?.literal ?? value(j + 2));
        }
      }
      // A constructor may be chained directly to its serving call.
      const last = value(eq) === "(" && tokens[eq].pair === end + 1 ? end + 1 : end;
      if (value(last + 1) === "." && startsServer(init, value(last + 2)) && value(last + 3) === "(" && tokens[last + 3].pair) {
        const arg = tokens[last + 4];
        add(last + 2, protocol, word, init.role || diagnostic(arg?.literal ?? arg?.value), init);
      } else if (["=", ":="].includes(value(eq)) && IDENTIFIER.test(value(eq - 1))) {
        scopes.at(-1).bindings.set(receiver(tokens, eq - 1), init);
      }
      continue;
    }
    if (!call) continue;
    if (packageName === "net/http" && HTTP_SERVE.test(method)) {
      const handler = value(end - 1);
      const metrics = tokens.slice(i + 4, end).some(t => t.value === "promhttp");
      const diagnosticMux = pprof && !defaultAppHandler && handler === "nil";
      add(i, "HTTP", word, role || diagnostic(handler) || (metrics && "metrics") || (diagnosticMux && "debug"));
    } else if (packageName === "github.com/prometheus/exporter-toolkit/web" &&
        ["Serve", "ServeMultiple", "ListenAndServe"].includes(method)) {
      const server = tokens.slice(i + 4, end).find(t => lookup(t.value)?.protocol === "HTTP");
      if (server) add(i, "HTTP", server.value, role, lookup(server.value));
    } else if (/^(Serve|Listen|Run|Start)/.test(method)) {
      const owner = receiver(tokens, i);
      const init = lookup(owner);
      if (init && startsServer(init, method)) add(i, init.protocol, owner, role || init.role, init);
    }
  }
}

// Only static import paths establish package identity. No values from calls
// or assignments are included in the evidence.
export function inspectGo(file, text) {
  const listeners = [], stores = [], bounds = [], rates = [];
  const result = { listeners, stores, bounds, rates };
  if (!/http|grpc|goleveldb|pebble|bolt|badger|tollbooth|ratelimit|time\/rate|netutil|SetBatchLimits|gin-gonic|gofiber|labstack/.test(text)) return result;
  if (/(?:^|\/)(?:testdata|testutil|mock|grpctesting|vendor)\//.test(file)) return result;
  const tokens = tokenize(text);
  const imports = importsOf(tokens);
  const engines = new Map();
  for (const [alias, { pkg, line, column }] of imports) {
    const engine = STORES.get(pkg);
    if (engine) engines.set(alias, { engine, file, line, kind: "import" });
    if (RATE_PACKAGES.has(pkg)) rates.push({ status: "declared", file, line, column, excerpt: pkg });
  }
  inspectCalls(file, tokens, imports, listeners, ({ value: alias, line, column }, pkg, method) => {
    const store = pkg && engines.get(alias);
    if (store && store.kind !== "open" && (method === "Open" || (method === "OpenFile" && store.engine === "LevelDB"))) {
      engines.set(alias, { ...store, kind: "open", line, importedAt: { file, line: store.line } });
    }
    if (RATE_PACKAGES.get(pkg)?.includes(method)) {
      rates.push({ status: "configured", file, line, column, excerpt: alias + "." + method });
    }
    if (pkg === "net/http" && method === "MaxBytesReader") bounds.push({ kind: "body bytes", file, line });
    if (pkg === "golang.org/x/net/netutil" && method === "LimitListener") bounds.push({ kind: "connections", file, line });
    if (method === "SetBatchLimits") bounds.push({ kind: "batch", file, line });
  });
  stores.push(...engines.values());
  return result;
}

// Prefer a serving call on a configured server field to a generic helper.
// Sorting only chooses the representative signal, never the active entry.
export function listenerRank(hit) {
  return hit.binding === "field" ? 2 : hit.binding === "local" ? 1 : 0;
}
