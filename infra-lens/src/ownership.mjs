// Repository-local contact hints only. No account, permissions or on-call
// lookups. One anchor file per package avoids assigning a caller's owner to
// the module it references.
const priority = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];

// Match one path segment without evaluating repository-supplied regexes.
function matchName(pattern, name) {
  let p = 0, n = 0, star = -1, restart = 0;
  while (n < name.length) {
    if (pattern[p] === "*") { star = p++; restart = n; }
    else if (pattern[p] === "?" || pattern[p] === name[n]) { p++; n++; }
    else if (star >= 0) { p = star + 1; n = ++restart; }
    else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

function matches(pattern, path) {
  const dirsOnly = pattern.endsWith("/");
  const glob = pattern.replace(/\/$/, "");
  const parts = path.split("/");
  if (!glob.includes("/")) {
    return parts.some((name, i) => (!dirsOnly || i + 1 < parts.length) && matchName(glob, name));
  }
  const tokens = glob.replace(/^\//, "").split("/");
  let indexes = new Set([0]);
  for (const token of tokens) {
    const next = new Set();
    for (const i of indexes) {
      if (token === "**") {
        for (let j = i; j <= parts.length; j++) next.add(j);
      } else if (i < parts.length && matchName(token, parts[i])) next.add(i + 1);
    }
    if (!next.size) return false;
    indexes = next;
  }
  return dirsOnly ? [...indexes].some(i => i < parts.length) : indexes.has(parts.length);
}

export function contactResolver(files) {
  const file = priority.find(path => files.has(path));
  const rules = [];
  if (file) {
    const lines = files.get(file).split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const [pattern, ...owners] = lines[i].replace(/#.*/, "").trim().split(/\s+/);
      if (!pattern || /[!\[\]\\]/.test(pattern)) continue;
      if (!owners.every(s => /^@[\w.-]+(?:\/[\w.-]+)?$|^[^@\s]+@[^@\s]+$/.test(s))) continue;
      rules.push({ pattern, owner: owners.join(" "), line: i + 1 });
    }
  }
  return (anchor, explicit) => {
    const paths = Array.isArray(anchor) ? anchor : [anchor];
    const path = paths[0];
    if (!path) return {};
    if (explicit) return { owner: explicit, ownerSource: { file: path } };
    const lookup = name => rules.find(r => matches(r.pattern, name));
    const rule = lookup(path);
    // Do not assign an entire group to the first file's reviewer.
    if (rule?.owner && !paths.every(name => lookup(name)?.owner === rule.owner)) return {};
    if (!rule?.owner) return {};
    return { owner: rule.owner, ownerSource: { file, line: rule.line, path } };
  };
}
