// Conservative, source-local checks. A match is a review prompt, never a
// claim that a call is reachable or that a buffer is too small.
const CALL = /\b(strcpy|strcat|sprintf|gets|system|popen|malloc|calloc|memcpy)\s*\(/g;
const TRIVIA = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;

function copySize(text, open) {
  // Find the third argument even when source/destination contain calls.
  let depth = 1;
  let arg = 1;
  let start;
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    if (ch === "," && depth === 1 && ++arg === 3) start = i + 1;
    if (ch === ")" && --depth === 0) return arg === 3 ? text.slice(start, i).trim() : null;
    if (ch === ";") break;
  }
  return null;
}

function isVariableSize(size) {
  if (!size) return false;
  const expr = size.replace(/\bsizeof\s*(?:\([^()]*\)|\*?\s*\w+)|\b(?:0x[\da-f]+|\d+)[ul]*\b/gi, "");
  return /\b\w*[a-z]\w*\b/.test(expr);
}

function uncheckedAssignment(prefix, rest) {
  // Only report a simple assignment when the next statement uses the
  // result without a guard. Do not infer control flow across functions.
  const variable = prefix.match(/\b([A-Za-z_]\w*)\s*=\s*(?:\([\w\s*]+\)\s*)?$/)?.[1];
  if (!variable || /\b(?:if|while|assert)\s*\(/.test(prefix)) return false;
  const after = rest.match(/^[^;{}]*;\s*([^;{}]+)/)?.[1];
  if (!after || /^(?:if|while|for|assert|switch|goto)\b|[?!]|&&|\|\||==|!=/.test(after)) return false;
  const access = new RegExp(`\\b${variable}\\s*(?:\\[|->)|\\*\\s*${variable}\\b`);
  const bufferCall = new RegExp(`\\b(?:memset|memcpy|memmove|strcpy|strcat|sprintf|gets)\\s*\\(\\s*${variable}\\b`);
  return access.test(after) || bufferCall.test(after);
}

// Preprocessor directives can span physical lines. Blank the whole
// logical directive without shifting the locations of later statements.
function withoutDirectives(text) {
  if (!text.includes("#")) return text;
  let continuation = false;
  return text.split("\n").map(line => {
    if (!continuation && !/^\s*#/.test(line)) return line;
    continuation = /\\[ \t]*\r?$/.test(line);
    return " ".repeat(line.length);
  }).join("\n");
}

// At a statement boundary a type name (including a typedef) and pointer
// qualifiers can introduce a prototype even inside a block. Leave expressions
// such as "return ..." and "else ..." alone. This is a lexical test only.
function declarationPrefix(prefix) {
  if (!prefix || /\b(?:return|co_return|co_await|co_yield|throw|else|do|case|new|delete)\b/.test(prefix)) return false;
  return /^[A-Za-z_]\w*(?:(?:::|\s+)[A-Za-z_]\w*)*[\s*]*$/.test(prefix);
}

// A namespace, linkage block, record or initializer also opens a brace.
// Headers may be statement fragments included inside functions. Recognize
// both parenthesized headers (including if) and branches without parentheses.
// Once inside a body, arbitrary nested blocks inherit that context.
function opensBody(prefix) {
  return /\)(?:\s*(?:const\b|volatile\b|noexcept\b|override\b|final\b|&))*(?:\s*->\s*[\w:*& ]+)?$/.test(prefix)
    || /^(?:else|do|try)$/.test(prefix)
    || /^[A-Z_][A-Z_0-9]*$/.test(prefix);
}

export function checkNativeCalls(path, text) {
  if (!/\b(?:strcpy|strcat|sprintf|gets|system|popen|malloc|calloc|memcpy)\b/.test(text)) return [];
  const code = withoutDirectives(text.replace(TRIVIA, s =>
    s.includes("\n") ? s.replace(/[^\n]+/g, run => " ".repeat(run.length)) : " ".repeat(s.length)));
  const bodyOnly = /\.(?:h|hpp|hxx|hh|inl)$/i.test(path)
    || /(?:^|[\\/])(?:include|usr[\\/]dummy-include)[\\/]/i.test(path);
  const findings = [];
  let offset = 0;
  let line = 1;
  let depth = 0;
  let bodyDepth = 0;
  let boundary = 0;
  const prefixAt = index => code.slice(Math.max(boundary, index - 256), index).trim();
  for (const match of code.matchAll(CALL)) {
    for (; offset < match.index; offset++) {
      const ch = code[offset];
      if (ch === "\n") line++;
      if (ch === "{") {
        depth++;
        if (bodyOnly && !bodyDepth && opensBody(prefixAt(offset))) bodyDepth = depth;
      } else if (ch === "}") {
        if (depth === bodyDepth) bodyDepth = 0;
        depth = Math.max(0, depth - 1);
      }
      if (ch === ";" || ch === "{" || ch === "}") boundary = offset + 1;
    }
    if (bodyOnly && !bodyDepth) continue;
    const api = match[1];
    const prefix = prefixAt(match.index);
    if (/(?:\.|->)$/.test(prefix)) continue;
    if (!depth && /^[\w\s*]+$/.test(prefix)) continue;
    if (declarationPrefix(prefix)) continue;
    let title, impact, fix, threshold;
    const open = match.index + match[0].length - 1;
    if (api === "malloc" || api === "calloc") {
      if (!uncheckedAssignment(prefix, code.slice(open + 1))) continue;
      threshold = "A simple allocation assignment is used in the next statement without a recognized guard.";
      title = `Review unchecked ${api} result`;
      impact = "The next statement uses the allocation without a visible failure check.";
      fix = "Check for a null result before using the allocated memory.";
    } else if (api === "memcpy") {
      if (!isVariableSize(copySize(code, open))) continue;
      threshold = "The copy length contains a variable after removing recognized constants and sizeof expressions.";
      title = "Review variable-length memcpy";
      impact = "The copy length depends on a runtime value.";
      fix = "Verify the length against both the source and destination bounds.";
    } else if (api === "system" || api === "popen") {
      threshold = "A direct shell invocation was found in a statement.";
      title = `Review shell invocation via ${api}`;
      impact = "The call passes a command to a shell.";
      fix = "Prefer an API with an explicit argument list and validate inputs.";
    } else {
      threshold = "A direct call without a destination capacity parameter was found in a statement.";
      title = `Review unbounded ${api} call`;
      impact = "The call does not take a destination capacity.";
      fix = "Use a size-aware operation and check the result.";
    }
    const column = match.index - code.lastIndexOf("\n", match.index - 1);
    const rule = {
      id: `native-calls:${api}`, version: 1, severity: "medium", threshold,
      limitation: "Review prompt only. Reachability and exploitability are not established.",
    };
    findings.push({ rule, title, impact, fix, evidence: { kind: "present", file: path, line, column, detail: `${api}()` } });
  }
  return findings;
}
