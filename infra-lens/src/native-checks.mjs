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

export function checkNativeCalls(path, text) {
  if (!/\b(?:strcpy|strcat|sprintf|gets|system|popen|malloc|calloc|memcpy)\b/.test(text)) return [];
  const code = withoutDirectives(text.replace(TRIVIA, s =>
    s.includes("\n") ? s.replace(/[^\n]+/g, run => " ".repeat(run.length)) : " ".repeat(s.length)));
  const header = /\.(?:h|hpp|hxx|hh|inl)$/i.test(path);
  const findings = [];
  let offset = 0;
  let line = 1;
  let depth = 0;
  for (const match of code.matchAll(CALL)) {
    for (; offset < match.index; offset++) {
      if (code[offset] === "\n") line++;
      if (code[offset] === "{") depth++;
      if (code[offset] === "}") depth = Math.max(0, depth - 1);
    }
    if (header && depth === 0) continue;
    const api = match[1];
    const prefix = code.slice(Math.max(0, match.index - 256), match.index).split(/[;{}]/).pop().trim();
    if (/(?:\.|->)$/.test(prefix)) continue;
    if (!depth && /^[\w\s*]+$/.test(prefix)) continue;
    if (/^(?:(?:extern|static|inline|const|unsigned|signed)\s+)*(?:char|int|void|FILE)\s*\**$/.test(prefix)) continue;
    let title, impact, fix;
    const open = match.index + match[0].length - 1;
    if (api === "malloc" || api === "calloc") {
      if (!uncheckedAssignment(prefix, code.slice(open + 1))) continue;
      title = `Review unchecked ${api} result`;
      impact = "The next statement uses the allocation without a visible failure check.";
      fix = "Check for a null result before using the allocated memory.";
    } else if (api === "memcpy") {
      if (!isVariableSize(copySize(code, open))) continue;
      title = "Review variable-length memcpy";
      impact = "The copy length depends on a runtime value.";
      fix = "Verify the length against both the source and destination bounds.";
    } else if (api === "system" || api === "popen") {
      title = `Review shell invocation via ${api}`;
      impact = "The call passes a command to a shell.";
      fix = "Prefer an API with an explicit argument list and validate inputs.";
    } else {
      title = `Review unbounded ${api} call`;
      impact = "The call does not take a destination capacity.";
      fix = "Use a size-aware operation and check the result.";
    }
    const column = match.index - code.lastIndexOf("\n", match.index - 1);
    findings.push({ title, impact, fix, evidence: { kind: "present", file: path, line, column, detail: `${api}()` } });
  }
  return findings;
}
