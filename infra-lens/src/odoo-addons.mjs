import { posix } from "node:path";

const NAME = /^[a-zA-Z0-9_]+$/;
const LIMIT = 256 * 1024;
const TOKEN = /\s+|#[^\n]*|(?:[rRuU])?(?:"""(?:\\[\s\S]|(?!""")[\s\S])*"""|'''(?:\\[\s\S]|(?!''')[\s\S])*'''|"(?:\\[^\n]|[^"\\\n])*"|'(?:\\[^\n]|[^'\\\n])*')|[^"'\s]/gy;
const PLAIN = /^(["'])([A-Za-z_0-9]+)\1$/;
const CLOSE = new Map([["{", "}"], ["[", "]"], ["(", ")"]]);

// Recognize a deliberately bounded subset of Python syntax. No import,
// execution, or interpretation of other manifest fields is needed.
export function odooManifest(file, text) {
  const dir = posix.dirname(file);
  if (dir === "." || !NAME.test(posix.basename(dir))) return null;
  const result = { dir, name: posix.basename(dir), file, dependencies: [] };
  const unsupported = () => ({ ...result, status: "unsupported" });
  if (text.length > LIMIT) return unsupported();
  const input = new RegExp(TOKEN);
  let line = 1;
  const tokens = [];
  while (input.lastIndex < text.length) {
    const match = input.exec(text);
    if (!match) return unsupported();
    const raw = match[0];
    if (!/^[\s#]/.test(raw)) tokens.push({ raw, line });
    for (const char of raw) if (char === "\n") line++;
  }
  const at = i => tokens[i]?.raw;
  if (at(0) !== "{") return unsupported();
  let i = 1;
  let found = false;
  const dependencies = new Map();
  for (; i < tokens.length && at(i) !== "}";) {
    // A computed key or dictionary unpack could override "depends".
    const key = PLAIN.exec(at(i) || "")?.[2];
    if (!key || at(++i) !== ":") return unsupported();
    const start = ++i;
    const stack = [];
    for (; i < tokens.length; i++) {
      const token = at(i);
      if (!stack.length && (token === "," || token === "}")) break;
      if (CLOSE.has(token)) stack.push(CLOSE.get(token));
      else if (/^[)\]}]$/.test(token) && token !== stack.pop()) return unsupported();
      if (stack.length > 64) return unsupported();
    }
    if (i === start || stack.length) return unsupported();
    if (key === "depends") {
      if (found || at(start) !== "[" || at(i - 1) !== "]") return unsupported();
      found = true;
      for (let j = start + 1; j < i - 1;) {
        const name = PLAIN.exec(at(j) || "")?.[2];
        if (!name) return unsupported();
        if (!dependencies.has(name)) dependencies.set(name, { name, line: tokens[j].line });
        if (++j < i - 1 && at(j++) !== ",") return unsupported();
      }
    }
    if (at(i) === ",") i++;
  }
  if (at(i) !== "}" || i !== tokens.length - 1) return unsupported();
  return { ...result, status: found ? "declared" : "not-declared", dependencies: [...dependencies.values()] };
}

export function odooGraph(addons) {
  const byName = new Map(), unresolved = [], edges = [];
  for (const addon of addons) {
    if (!byName.has(addon.name)) byName.set(addon.name, []);
    byName.get(addon.name).push(addon);
  }
  for (const { dir, file, dependencies } of addons) {
    for (const { name, line } of dependencies) {
      const targets = byName.get(name) ?? [];
      if (targets.length === 1 && targets[0].status !== "unsupported") {
        edges.push({ fromDir: dir, toDir: targets[0].dir, kind: "odoo-depends", target: name,
          file: file + ":" + line, source: targets[0].file });
      } else {
        const reason = !targets.length ? "not-scanned" : targets.length > 1 ? "ambiguous-name" : "unsupported-manifest";
        unresolved.push({ file, line, target: name, reason });
      }
    }
  }
  return { edges, evidence: { manifests: addons.map(({ dependencies, ...record }) => record), unresolved } };
}
