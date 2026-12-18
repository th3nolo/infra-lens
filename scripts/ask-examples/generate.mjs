import { execFileSync } from "node:child_process";
import { realpathSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const seed = JSON.parse(readFileSync(new URL("./etcd.json", import.meta.url), "utf8"));
const sha = /^[a-f0-9]{40}$/;
function git(root, ...args) {
  return execFileSync("git", ["--no-replace-objects", "--no-lazy-fetch", "-C", root, ...args], {
    encoding: "utf8", maxBuffer: 1024 * 1024, timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
  }).trimEnd();
}
function readPinned(dir, { repo, revision, file, blob }) {
  const root = realpathSync(join(dir, repo.split("/")[1]));
  if (!sha.test(revision) || !sha.test(blob) || git(root, "rev-parse", "--show-toplevel") !== root ||
      git(root, "rev-parse", "--verify", revision + "^{commit}") !== revision ||
      !["100644", "100755"].some(mode => git(root, "ls-tree", revision, "--", file) ===
        `${mode} blob ${blob}\t${file}`)) throw new Error(`Unexpected pinned source: ${repo}:${file}`);
  return { root, lines: git(root, "cat-file", "blob", blob).split("\n") };
}
export function readWitnesses(dir) {
  const { lines } = readPinned(dir, seed.source);
  return seed.targets.map(({ module, version, line, ...target }) => {
    const dest = readPinned(dir, target);
    const seen = lines[line - 1]?.trim().split(/\s+/);
    if (!isDeepStrictEqual(seen, [module, version]) ||
        dest.lines[0] !== `module ${module}` ||
        git(dest.root, "rev-parse", "--verify", `refs/tags/${version}^{commit}`) !== target.revision) {
      throw new Error(`Unverified Go requirement: ${module} ${version}`);
    }
    return { from: seed.source.repo, to: target.repo, module, version,
      evidence: [{ ...seed.source, line, text: lines[line - 1].trim() },
        { ...target, line: 1, text: dest.lines[0] }] };
  });
}

const en = {
  incoming: id => `what directly depends on ${id}?`,
  outgoing: id => `what does ${id} directly depend on?`,
  path: (a, b) => `path from ${a} to ${b}?`,
};
const es = {
  incoming: id => `¿qué depende directamente de ${id}?`,
  outgoing: id => `¿de qué depende directamente ${id}?`,
  path: (a, b) => `¿ruta de ${a} a ${b}?`,
};
const shape = {
  en: { incoming: /^what directly depends on ([\w/-]+)\?$/,
    outgoing: /^what does ([\w/-]+) directly depend on\?$/, path: /^path from ([\w/-]+) to ([\w/-]+)\?$/ },
  es: { incoming: /^¿qué depende directamente de ([\w/-]+)\?$/,
    outgoing: /^¿de qué depende directamente ([\w/-]+)\?$/, path: /^¿ruta de ([\w/-]+) a ([\w/-]+)\?$/ },
};
const ambiguous = { en: "what directly depends on it?", es: "¿qué depende directamente de eso?" };

function expected(witnesses, intent) {
  if (intent.kind === "ambiguous") {
    return { outcome: "abstain-ambiguous", interpretations: witnesses.map(w => w.to) };
  }
  const edges = witnesses.filter(w => intent.kind === "outgoing" ? w.from === intent.first
    : intent.kind === "incoming" ? w.to === intent.first : w.from === intent.first && w.to === intent.second);
  return { outcome: edges.length ? "found" : "not-observed-in-curated-snapshot", edges };
}

// Separate reader of the restricted question grammar. Never asks infra_ask to supply labels.
export function verifyCase(witnesses, row) {
  const grammar = Object.hasOwn(shape, row.language) ? shape[row.language] : null;
  if (!grammar || row.family !== seed.family || row.split !== "development") return false;
  const matches = row.question === ambiguous[row.language] ? [] : Object.entries(grammar).flatMap(([kind, pattern]) => {
    const m = pattern.exec(row.question);
    return m ? [{ kind, first: m[1], ...(m[2] ? { second: m[2] } : {}) }] : [];
  });
  if (row.question === ambiguous[row.language] && new Set(witnesses.map(w => w.to)).size > 1) {
    matches.push({ kind: "ambiguous" });
  }
  const nodes = new Set(witnesses.flatMap(w => [w.from, w.to]));
  return matches.length === 1 && isDeepStrictEqual(matches[0], row.intent) &&
    (row.intent.kind === "ambiguous" || (nodes.has(row.intent.first) &&
      (row.intent.kind !== "path" || nodes.has(row.intent.second)))) &&
    isDeepStrictEqual(expected(witnesses, matches[0]), row.expected);
}

export function generate(witnesses) {
  const cases = [];
  for (const [language, templates] of [["en", en], ["es", es]]) {
    const add = (question, intent) => cases.push({ family: seed.family, split: "development", language,
      question, intent, expected: expected(witnesses, intent) });
    for (const w of witnesses) {
      add(templates.incoming(w.to), { kind: "incoming", first: w.to });
      add(templates.path(w.from, w.to), { kind: "path", first: w.from, second: w.to });
      add(templates.path(w.to, w.from), { kind: "path", first: w.to, second: w.from });
    }
    const [origin] = witnesses;
    add(templates.outgoing(origin.from), { kind: "outgoing", first: origin.from });
    add(ambiguous[language], { kind: "ambiguous" });
  }
  if (!cases.every(row => verifyCase(witnesses, row))) throw new Error("Generated case failed verification");
  return { schemaVersion: 1, scope: "curated-direct-requirements-only", cases };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { clones: { type: "string" }, out: { type: "string" } } });
  if (!values.clones || !values.out) throw new Error("Usage: node generate.mjs --clones DIR --out FILE");
  const dataset = generate(readWitnesses(values.clones));
  writeFileSync(values.out, JSON.stringify(dataset, null, 2) + "\n", { flag: "wx" });
  console.log(`Verified ${dataset.cases.length} development cases from one source family`);
}
