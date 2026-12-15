import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { extname, join } from "node:path";

const IGNORE_DIRS = new Set([
  ".git", "node_modules", ".next", "dist", "build", ".venv", "venv",
  "__pycache__", "coverage", ".turbo", "target", "vendor", ".terraform",
  "bin", "obj", ".idea", ".vscode", ".gradle", ".infra-lens",
]);
const TOOLING_DIRS = new Set([
  "tools", "scripts", "docs", "documentation", "infra-lens", ".agents", "examples", "fixtures", "test", "tests", "__tests__",
]);
const CI_META_DIRS = new Set([
  ".github", ".gitlab", ".circleci", ".buildkite", ".devcontainer", ".vscode", ".husky",
]);
const NON_PRODUCT_PATH_RE = /(^|\/)(tests?|__tests__|fixtures?|evals?|examples?|benchmarks?|mocks?|stubs?|docs|documentation)(\/|$)|(^|\/)test_[^/]+\.[^/]+$|_test\.[^/]+$|\.(test|spec)\.[^/]+$/i;

const EXTENSIONS = {
  "Node/TS": ["ts", "tsx", "js", "mjs", "cjs"],
  Python: ["py"], Rust: ["rs"], Go: ["go"], "Java/JVM": ["java", "kt"],
  ".NET": ["cs"], Ruby: ["rb"], PHP: ["php"],
  C: ["c", "h"], "C++": ["cc", "cpp", "cxx", "hpp", "hxx", "hh", "inl"],
  Assembly: ["s", "asm"], "Objective-C": ["m"],
};
const languages = new Map(Object.entries(EXTENSIONS).flatMap(([lang, exts]) => exts.map((ext) => [ext, lang])));
export const sourceGlobs = Array.from(languages.keys(), (ext) => `*.${ext}`);

export function sourceLanguage(path) {
  const ext = extname(path).slice(1);
  return ext === "C" ? "C++" : languages.get(ext.toLowerCase());
}

// A path can serve more than one purpose (e.g. setup.py, compose.yaml).
const CONFIG_TYPES = {
  manifest: /(^|\/)(package\.json|pyproject\.toml|setup\.py|requirements[^/]*\.txt|Pipfile|go\.mod|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml)$|\.(csproj|fsproj|sln)$/i,
  build: /(^|\/)(Makefile|Kbuild(\.include)?|Kconfig)$/,
  yaml: /\.ya?ml$/i,
  docker: /(^|\/)Dockerfile(\.[^/]+)?$/i,
  compose: /(^|\/)(docker-)?compose(\.[^/]+)?\.ya?ml$/i,
  nginx: /(^|\/)[^/]*nginx[^/]*\.(conf|template)$/i,
  traefik: /(^|\/)[^/]*traefik[^/]*\.(ya?ml|toml)$/i,
  caddy: /(^|\/)Caddyfile$/i,
  envoy: /(^|\/)[^/]*envoy[^/]*\.(ya?ml|json)$/i,
  terraform: /\.tf$/i,
  cdk: /(^|\/)cdk\.json$/i,
  bicep: /\.bicep$/i,
  pulumi: /(^|\/)Pulumi\.ya?ml$/i,
  helm: /(^|\/)Chart\.ya?ml$/i,
  kustomize: /(^|\/)kustomization\.ya?ml$/i,
  sam: /(^|\/)(template|sam|serverless|cloudformation|[^/]*stack[^/]*)\.(ya?ml|json)$/i,
  ci: /(^|\/)(\.github\/workflows\/.+\.ya?ml|\.gitlab-ci\.ya?ml|azure-pipelines\.ya?ml|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/i,
  action: /(^|\/)action\.ya?ml$/i,
  hook: /(^|\/)\.pre-commit-hooks\.ya?ml$/i,
  workspace: /(^|\/)pnpm-workspace\.ya?ml$/i,
};
const configTypes = Object.entries(CONFIG_TYPES);

// Iterate without a call-stack depth limit. Inventory ignored subtrees by name
// only, so each file has a disposition without reading dependencies or VCS data.
function* walk(root, skipped) {
  const pending = [{ path: "", ignored: false }];
  const visited = new Set();
  while (pending.length) {
    const { path, ignored } = pending.pop();
    const full = join(root, path);
    let entries;
    try {
      const real = realpathSync.native(full);
      if (visited.has(real)) {
        skipped.push({ path, reason: "revisited-directory" });
        continue;
      }
      visited.add(real);
      entries = readdirSync(full, { withFileTypes: true });
    } catch (err) {
      if (!path) throw err;
      skipped.push({ path, reason: "unreadable-directory" });
      continue;
    }
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const child = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skipped.push({ path: child, reason: "symlink" });
      } else if (entry.isDirectory()) {
        pending.push({ path: child, ignored: ignored || IGNORE_DIRS.has(entry.name) });
      } else if (ignored || !entry.isFile()) {
        skipped.push({ path: child, reason: ignored ? "ignored" : "special-file" });
      } else {
        yield child;
      }
    }
  }
}

// Each supported file is read once. Callers retain matches and metadata, never
// the combined source tree. Read failures must not count as negative evidence.
export function scanInputs(root, analyze) {
  const analyzed = [];
  const skipped = [];
  for (const path of walk(root, skipped)) {
    const language = sourceLanguage(path);
    const types = new Set();
    for (const [type, pattern] of configTypes) if (pattern.test(path)) types.add(type);
    if (!language && !types.size) {
      skipped.push({ path, reason: "unsupported" });
      continue;
    }
    let data;
    try {
      data = readFileSync(join(root, path));
    } catch {
      skipped.push({ path, reason: "unreadable" });
      continue;
    }
    if (data.includes(0)) {
      skipped.push({ path, reason: "binary" });
      continue;
    }
    const top = path.split("/", 1)[0].toLowerCase();
    const tooling = TOOLING_DIRS.has(top) || NON_PRODUCT_PATH_RE.test(path);
    const product = !tooling && !CI_META_DIRS.has(top) && !types.has("ci");
    analyze({ path, language, types, product, tooling, text: data.toString("utf8") });
    analyzed.push(path);
  }
  analyzed.sort();
  skipped.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { total: analyzed.length + skipped.length, analyzed, skipped, capsApplied: [] };
}

export function describeCoverage({ total, analyzed, skipped }) {
  const reasons = new Map();
  for (const { reason } of skipped) reasons.set(reason, (reasons.get(reason) || 0) + 1);
  const breakdown = Array.from(reasons, ([reason, count]) => `${count} ${reason}`).join(", ");
  const incomplete = reasons.has("unreadable-directory") || reasons.has("revisited-directory");
  return `Analyzed ${analyzed.length} of ${total} ${incomplete ? "known paths" : "files"} (${skipped.length} skipped${breakdown ? `: ${breakdown}` : ""})`;
}
