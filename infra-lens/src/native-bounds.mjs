// These are certificates for a narrow set of common source forms, not a C
// parser. An unsupported expression keeps the existing review prompt. Work
// only on a bounded suffix of the current function, with strings/comments
// masked at their original offsets (except when decoding the actual format).
const IDENTIFIER = /^[A-Za-z_]\w*$/;
const MAX_LOCAL = 4096;

export function callArguments(code, open) {
  const args = [];
  let depth = 1, start = open + 1;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (ch === ";") break;
    if (ch === "(") depth++;
    if (ch === ")" && --depth === 0) {
      args.push([start, i]);
      return args;
    }
    if (depth === 1 && ch === ",") {
      if (args.length >= 32) return [];
      args.push([start, i]);
      start = i + 1;
    }
  }
  return [];
}

function stillVisible(tail, name) {
  // Declared in a closed child scope, or potentially shadowed.
  if (new RegExp(String.raw`(?:(?!\bsizeof\b)\b\w+\s+|[*,&]\s*)${name}\b`).test(tail)) return false;
  let nested = 0;
  for (const ch of tail) {
    if (ch === "{") nested++;
    if (ch === "}" && --nested < 0) return false;
  }
  return true;
}

export function localArray(prefix, name) {
  if (!IDENTIFIER.test(name) || name.length > 100) return null;
  // Only actual local byte arrays count. Function array parameters decay to
  // pointers. A later declaration or an expired block invalidates the match.
  const re = new RegExp(String.raw`(?:^|[;{}])\s*(?:static\s+)?(?:const\s+)?(?:(?:un)?signed\s+)?(?:char|uint8_t)\s+${name}\s*\[\s*([1-9]\d{0,8})\s*\]\s*(?=;|=\s*\{\s*0?\s*\}\s*;)`, "g");
  let found;
  for (const match of prefix.matchAll(re)) found = match;
  if (!found) return null;
  const tail = prefix.slice(found.index + found[0].length);
  return stillVisible(tail, name) ? Number(found[1]) : null;
}

// Only ordinary printable narrow literals, simple escapes and literal
// concatenation. Hex/octal escapes can encode a conversion character.
export function literal(raw) {
  if (!raw || raw.length > MAX_LOCAL) return null;
  const piece = /"((?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\[\\'"abfnrtv?])*)"\s*/y;
  let value = "";
  while (piece.lastIndex < raw.length) {
    const match = piece.exec(raw);
    if (!match) return null;
    value += match[1].replace(/\\./g, "x");
  }
  return value;
}

export function formatFits(code, text, scope, at, args) {
  if (args.length < 2 || at - scope > MAX_LOCAL || text.slice(scope, at).includes("#")) return false;
  const dst = code.slice(...args[0]).trim();
  const capacity = localArray(code.slice(scope, at), dst);
  if (!capacity) return false;
  const format = literal(text.slice(...args[1]).trim());
  if (format == null) return false;
  let length = 1, count = 2; // include the trailing zero
  const conversion = /%-?(\d{0,8})(?:\.(\d{1,8}))?([csdi])/y;
  for (let i = 0; i < format.length;) {
    if (format[i] !== "%") { i++; length++; continue; }
    if (format[i + 1] === "%") { i += 2; length++; continue; }
    conversion.lastIndex = i;
    const field = conversion.exec(format);
    if (!field || ++count > args.length) return false;
    const [, width, precision, specifier] = field;
    const argument = text.slice(...args[count - 1]).trim();
    if (!argument) return false;
    // A width pads short values. Only precision caps an unknown string.
    let bytes;
    if (specifier === "s") {
      bytes = precision != null ? Number(precision) : literal(argument)?.length;
      if (bytes == null) return false;
    } else if (specifier === "c") {
      if (precision != null) return false;
      bytes = 1;
    } else {
      // Narrow decimal literals that fit even a 16-bit int. A field width
      // or an int cast alone does not prove any portable maximum.
      if (!/^-?(?:0|[1-9]\d{0,4})$/.test(argument) || Math.abs(Number(argument)) > 32767) return false;
      const sign = Number(argument.startsWith("-"));
      bytes = sign + Math.max(argument.length - sign, Number(precision ?? 0));
    }
    length += Math.max(Number(width), bytes);
    i = conversion.lastIndex;
  }
  return count === args.length && length <= capacity;
}

function limitOf(expr, dst, capacity) {
  if (/^(?:0|[1-9]\d{0,8})[uUlL]*$/.test(expr)) return parseInt(expr, 10);
  if (/^0[xX][a-fA-F0-9]{1,8}[uUlL]*$/.test(expr)) return parseInt(expr, 16);
  const name = expr.match(/^sizeof\s*(?:\(\s*(\w+)\s*\)|\s+(\w+))$/);
  return name && (name[1] || name[2]) === dst ? capacity : null;
}

function bounded(condition, tail, keyword, size, dst, capacity, sourceSize) {
  if (!capacity || !["if", "while", "for"].includes(keyword)) return false;
  const maximum = Math.min(capacity, sourceSize ?? Infinity);
  const terms = condition.match(/^([^<>=!&|]+?)\s*(<=?|>=?)\s*([^<>=!&|]+)$/);
  if (!terms) return false;
  let [, left, op, right] = terms;
  if (right === size) {
    op = (op[0] === "<" ? ">" : "<") + op.slice(1);
    right = left;
  } else if (left !== size) return false;
  const cap = limitOf(right, dst, capacity);
  if (cap == null) return false;
  // Require the guard to directly govern the call, or to reject/clamp
  // larger values immediately before it. No intervening statements.
  if (op[0] === "<") return (tail === "" || tail === "{") && cap - (op === "<" ? 1 : 0) <= maximum;
  if (keyword !== "if" || cap - (op === ">=" ? 1 : 0) > maximum) return false;
  if (tail.startsWith("{") && tail.endsWith("}")) tail = tail.slice(1, -1).trim();
  if (/^return\b[^;{}]*;$/.test(tail)) return true;
  const clamp = tail.match(/^(\w+)\s*=\s*([^;{}]+?)\s*;$/);
  if (!clamp || clamp[1] !== size) return false;
  const value = limitOf(clamp[2], dst, capacity);
  return value != null && value <= maximum;
}

function unsignedLength(prefix, name) {
  const type = String.raw`(?:size_t|uint(?:8|16|32|64)_t|unsigned(?:\s+int)?)`;
  const decl = new RegExp(String.raw`[({;,]\s*(?:const\s+)?${type}\s+${name}\b`, "g");
  let found;
  for (const match of prefix.matchAll(decl)) found = match;
  return found && stillVisible(prefix.slice(found.index + found[0].length), name);
}

// A paired size expression is a triage hint only. The types of fields,
// macro definitions and the actual readable extent remain unverified.
function pairedLimits(dst, src, size) {
  if (size.length > 512 || !/^(?:min|MIN|min_t)\s*\(/.test(size)) return false;
  const compact = size.replace(/\s/g, "");
  const open = compact.indexOf("(");
  const args = callArguments(compact, open);
  if (args.length !== (compact.startsWith("min_t(") ? 3 : 2) || args.at(-1)[1] !== compact.length - 1) return false;
  const [a, b] = args.slice(-2).map(span => compact.slice(...span));
  const target = "sizeof(" + dst.replace(/\s/g, "") + ")";
  const limit = a === target ? b : b === target ? a : null;
  if (!limit) return false;
  const from = src.replace(/\s/g, "");
  return limit === "sizeof(" + from + ")" || limit === "strlen(" + from + ")" ||
    /^(?:[\w.]+->)*[\w.]*(?:len|length|size|count|bytes)$/i.test(limit);
}

export function copyGuard(code, text, scope, at, args, size) {
  const name = size.match(/\b[A-Za-z_]\w*\b/)?.[0];
  if (!name || name.length > 100) return {};
  const start = Math.max(scope, at - MAX_LOCAL);
  const local = code.slice(start, at);
  const mention = new RegExp(String.raw`(?:\b${name}\s*(?:[<>]|==|!=)|(?:[<>]=?|==|!=)\s*${name}\b)`);
  const tests = /\b(if|while|for|assert|VERIFY_CHECK)\s*\(((?:[^(){}]|\([^(){}]*\))*)\)/g;
  let candidate;
  for (const match of local.matchAll(tests)) {
    const [, keyword, test] = match;
    const condition = (keyword === "for" ? test.split(";")[1] : test)?.trim();
    if (condition && mention.test(condition)) candidate = { match, keyword, condition };
  }
  const dst = code.slice(...args[0]).trim();
  const src = code.slice(...args[1]).trim();
  if (pairedLimits(dst, src, size)) return { paired: true };
  if (!candidate) return {};
  const { match, keyword, condition } = candidate;
  const guard = start + match.index;
  const quoted = src ? null : literal(text.slice(...args[1]).trim());
  const sourceSize = quoted != null ? quoted.length + 1 : localArray(local, src);
  const before = local.slice(0, match.index).trimEnd();
  const tail = local.slice(match.index + match[0].length).trim();
  // Signed lengths may be negative before conversion. Do not rely on
  // assertions, conditional compilation, or calls that could mutate a size.
  if (name === size && start === scope && (IDENTIFIER.test(src) || quoted != null)
      && /[;{}]$/.test(before) && !text.slice(start, at).includes("#")
      && unsignedLength(local, name)
      && bounded(condition, tail, keyword, size, dst, localArray(local, dst), sourceSize)) {
    return { skip: true };
  }
  if (name === size && start === scope && keyword === "if" && (tail === "" || tail === "{") &&
      localArray(local, dst) && sourceSize && unsignedLength(before, name) && !text.slice(start, at).includes("#")) {
    const limits = [dst, src].map(x => "sizeof(" + x + ")");
    const tests = condition.replace(/\s/g, "").split("&&");
    if (tests.length === 2 && limits.every(limit => tests.includes(name + "<=" + limit))) return { paired: true, guard };
  }
  return { guard };
}
