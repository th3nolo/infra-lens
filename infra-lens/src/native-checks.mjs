import { callArguments, copyGuard, formatFits, literal, localArray } from "./native-bounds.mjs";

// Conservative, source-local checks. A match is a review prompt, never a
// claim that a call is reachable or that a buffer is too small.
const CALL = /\b(strcpy|strcat|sprintf|gets|system|popen|malloc|calloc|memcpy)\s*\(/g;
const TRIVIA = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;

// Store the complete policy once per API. Different sites of the same
// versioned rule can have different levels in a single snapshot.
function priority(api, code, text, scope, at, args, paired) {
  if (api === "gets") return ["critical", "Critical because gets has no input length limit."];
  if (api === "memcpy") {
    return [paired ? "low" : "medium", "Low for visible source and destination limits together, medium for other unresolved lengths."];
  }
  const prefix = code.slice(Math.max(scope, at - 4096), at);
  if (api === "malloc" || api === "calloc") {
    const input = /\bcopy_from_user\s*\(/.test(prefix) ||
      /\b\w*(?:ioctl|netlink|_store|_show)\w*\s*\(/.test(prefix.split("{", 1)[0]);
    return [input ? "high" : "medium", "High after copy_from_user or in an ioctl, netlink, store or show callback, medium elsewhere."];
  }
  const raw = index => args[index] ? text.slice(...args[index]).trim() : "";
  if (api === "system" || api === "popen") {
    const dynamic = args.length && literal(raw(0)) == null;
    return [dynamic ? "high" : "medium", "High for a command without a recognized string literal, medium for a literal command."];
  }
  const fixed = args.length >= 2 && localArray(prefix, code.slice(...args[0]).trim());
  const unbounded = api === "sprintf" || literal(raw(1)) == null;
  return [fixed && unbounded ? "high" : "medium",
    "High for a fixed local byte array with an unresolved format or nonliteral input, medium otherwise."];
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
  const scopes = [];
  let bodyDepth = 0;
  let boundary = 0;
  const prefixAt = index => code.slice(Math.max(boundary, index - 256), index).trim();
  for (const match of code.matchAll(CALL)) {
    for (; offset < match.index; offset++) {
      const ch = code[offset];
      if (ch === "\n") line++;
      if (ch === "{") {
        depth++;
        const head = code.slice(Math.max(boundary, offset - 256), offset).trimStart();
        const body = opensBody(head.trimEnd());
        const routine = body && head.includes("(") && !/^(?:if|else|for|while|switch|catch)\b/.test(head);
        scopes.push(routine ? offset - head.length : (scopes.at(-1) ?? boundary));
        if (bodyOnly && !bodyDepth && body) bodyDepth = depth;
      } else if (ch === "}") {
        scopes.pop();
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
    let title, impact, fix, threshold, guard;
    const scope = scopes.at(-1) ?? 0;
    const open = match.index + match[0].length - 1;
    const args = callArguments(code, open);
    let paired = false;
    if (api === "malloc" || api === "calloc") {
      if (!uncheckedAssignment(prefix, code.slice(open + 1))) continue;
      threshold = "A simple allocation assignment is used in the next statement without a recognized guard.";
      title = `Review unchecked ${api} result`;
      impact = "The next statement uses the allocation without a visible failure check.";
      fix = "Check for a null result before using the allocated memory.";
    } else if (api === "memcpy") {
      const size = args.length === 3 && code.slice(...args[2]).trim();
      if (!isVariableSize(size)) continue;
      const result = copyGuard(code, text, scope, match.index, args, size);
      if (result.skip) continue;
      paired = result.paired;
      if (result.guard != null) {
        const delta = code.slice(result.guard, match.index).split("\n").length - 1;
        guard = { file: path, line: line - delta, column: result.guard - code.lastIndexOf("\n", result.guard - 1), status: "unverified" };
      }
      threshold = "No local upper bound on the variable copy length was confirmed to fit the destination and any known source size.";
      title = "Review variable-length memcpy";
      impact = "The copy length depends on a runtime value.";
      fix = "Verify the length against both the source and destination bounds.";
    } else if (api === "system" || api === "popen") {
      threshold = "A direct shell invocation was found in a statement.";
      title = `Review shell invocation via ${api}`;
      impact = "The call passes a command to a shell.";
      fix = "Prefer an API with an explicit argument list and validate inputs.";
    } else {
      if (api === "sprintf" && formatFits(code, text, scope, match.index, args)) continue;
      threshold = api === "sprintf"
        ? "The formatted output, including its terminator, could not be proven to fit a local byte array."
        : "A direct call without a destination capacity parameter was found in a statement.";
      title = `Review unbounded ${api} call`;
      impact = "The call does not take a destination capacity.";
      fix = "Use a size-aware operation and check the result.";
    }
    const column = match.index - code.lastIndexOf("\n", match.index - 1);
    const [severity, severityRule] = priority(api, code, text, scope, match.index, args, paired);
    const rule = {
      id: `native-calls:${api}`, version: api === "memcpy" || api === "sprintf" ? 3 : 2, severity, severityRule, threshold,
      limitation: "Review prompt only. Reachability and exploitability are not established.",
    };
    const evidence = { kind: "present", file: path, line, column, detail: `${api}()` };
    if (guard) evidence.guard = guard;
    findings.push({ rule, title, impact, fix, evidence });
  }
  return findings;
}
