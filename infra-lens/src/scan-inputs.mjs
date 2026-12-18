import { manifestPath as dependencyManifestPath, pinPath as dependencyPinPath, vendorModulesPath, isSetupDeclaration } from "./dependency-inputs.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { extname, join, posix } from "node:path";
import { detectNativeWorkspace, LICENSE_MARKER } from "./native-workspace.mjs";
import { recordEmbeddedAssets } from "./go-packages.mjs";
import { pollyVendorMarkers } from "./polly-vendor.mjs";

const IGNORE_DIRS = new Set([
  ".git", "node_modules", ".next", "dist", ".venv", "venv",
  "__pycache__", "coverage", ".turbo", ".terraform",
  "bin", "obj", ".idea", ".vscode", ".gradle", ".infra-lens",
]);
const TOOLING_DIRS = new Set([
  "tools", "scripts", "docs", "documentation", "infra-lens", ".agents", "examples", "fixtures", "test", "tests", "__tests__",
]);
const UTILITY = /^(?:(?:services|apps|packages|cmd|microservices)\/[^/]+\/)?utils?\//i;
const CI_META_DIRS = new Set([
  ".github", ".gitea", ".gitlab", ".circleci", ".buildkite", ".devcontainer", ".vscode", ".husky",
]);
const NON_PRODUCT_PATH_RE = /(^|\/)(tests?|testdata|__tests__|fixtures?|evals?|examples?|benchmarks?|mocks?|stubs?|docs|documentation)(\/|$)|(^|\/)test_[^/]+\.[^/]+$|_test\.[^/]+$|\.(test|spec)\.[^/]+$/i;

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

export function isScriptSource(path) {
  return /^scripts\//i.test(path) && !NON_PRODUCT_PATH_RE.test(path);
}

// A path can serve more than one purpose (e.g. setup.py, compose.yaml).
const CONFIG_TYPES = {
  codeowners: /^(?:\.github\/|docs\/)?CODEOWNERS$/,
  manifest: /(^|\/)(package\.json|pyproject\.toml|setup\.py|requirements[^/]*\.txt|Pipfile|go\.mod|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml)$|\.(csproj|fsproj|sln)$/i,
  build: /(^|\/)(Makefile|Kbuild(\.include)?|Kconfig)$/,
  yaml: /\.ya?ml$/i,
  docker: /(^|\/)(?:Dockerfile(?:\.[^/]+)?|[^/]+\.dockerfile)$/i,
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
  ci: /(^|\/)((?:\.github|\.gitea)\/workflows\/.+\.ya?ml|\.gitlab-ci\.ya?ml|azure-pipelines\.ya?ml|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/i,
  action: /(^|\/)action\.ya?ml$/i,
  hook: /(^|\/)\.pre-commit-hooks\.ya?ml$/i,
  workspace: /(^|\/)pnpm-workspace\.ya?ml$/i,
};
const configTypes = Object.entries(CONFIG_TYPES);

export function isWorkflowPath(path) {
  return CONFIG_TYPES.ci.test(path);
}

// These names also occur in source trees. Only consult the local index for
// ambiguous paths, never follow symlinks or run a repository's fsmonitor hook.
const AMBIGUOUS = new Set(["build", "target", "vendor"]);
const BUILD_FRAGMENT = /(?:^|\/)(?:Makefile|Kbuild|Kconfig)[._-][^/]+$|\.(?:mk|make|include)$/;
function trackedPaths(root) {
  if (!existsSync(join(root, ".git"))) return null;
  try {
    const output = execFileSync("git", [
      "--no-optional-locks", "-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--",
      ...Array.from(AMBIGUOUS, name => `:(glob)**/${name}/**`),
    ], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
      maxBuffer: Infinity,
    });
    return new Set(output.split("\0"));
  } catch {
    // Source archives and installations without Git use build evidence below.
    return null;
  }
}

// Iterate without a call-stack depth limit. Inventory ignored subtrees by name
// only, so each file has a disposition without reading dependencies or VCS data.
function* walk(root, skipped, includes, buildPaths, vendorTrees) {
  const pending = [{ path: "", ignored: false }];
  const visited = new Set();
  const deferred = [];
  const fragments = new Map();
  let tracked, workspaceOwns;
  while (pending.length) {
    const { path, ignored, ambiguous, kbuild, parentBuild, generated, upstream, goParent } = pending.pop();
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
    if (!path) workspaceOwns = detectNativeWorkspace(root, entries);
    // Classify the outermost dependency once. A project's own license and
    // build description at the scan root say nothing about its ownership.
    let vendor = upstream;
    if (path && !ignored && !vendor) {
      const named = /(?:^|\/)(?:vendor|third[_-]party)$/i.test(path);
      const build = entries.find(e => e.isFile() && e.name === "CMakeLists.txt");
      const license = entries.find(e => e.isFile() && LICENSE_MARKER.test(e.name));
      const mirrored = workspaceOwns && license && pollyVendorMarkers(root, path, license.name);
      if (named || mirrored || (build && license && !workspaceOwns?.(path, license.name))) {
        vendor = { path, basis: named ? "directory" : mirrored ? "declared-upstream-mirror" : "build-and-license",
          markers: named ? [] : mirrored || [build.name, license.name], fileCount: 0, nativeFiles: [] };
        vendorTrees.push(vendor);
      }
    }
    const kernel = kbuild || entries.some(e => e.isFile() && /^(Kbuild|Kconfig)$/.test(e.name));
    const goModule = goParent || entries.some(e => e.isFile() && e.name === "go.mod");
    const goTests = goModule && entries.some(e => e.name.endsWith("_test.go")) &&
      !entries.some(e => e.name === "package.json");
    const goTestsOnly = goTests && !entries.some(e => e.name.endsWith(".go") && !e.name.endsWith("_test.go"));
    const output = generated || (ambiguous && entries.some(e => e.name === "CMakeFiles" || e.name === "CMakeCache.txt"));
    const nativeTree = parentBuild || (ambiguous && entries.some(e => e.isFile() && CONFIG_TYPES.build.test(e.name)));
    // Embedded scripts may sort before their Go declaration. Read the Go
    // files first, while retaining the original order among files of each kind.
    entries.sort((a, b) => Number(b.name.endsWith(".go")) - Number(a.name.endsWith(".go")) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const child = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skipped.push({ path: child, reason: "symlink" });
      } else if (entry.isDirectory()) {
        pending.push({
          path: child, ignored: ignored || IGNORE_DIRS.has(entry.name), upstream: vendor, goParent: goModule,
          ambiguous: ambiguous || AMBIGUOUS.has(entry.name),
          kbuild: kernel && (path !== "" || !AMBIGUOUS.has(entry.name)),
          parentBuild: nativeTree,
          generated: output || /(^|\/)target\/(debug|release)$/.test(child),
        });
      } else if (ignored || !entry.isFile()) {
        skipped.push({ path: child, reason: ignored ? "ignored" : "special-file" });
      } else if (vendor) {
        vendor.fileCount++;
        const nativeFile = /\.(c|h|cc|cpp|cxx|hpp|hxx|hh|inl|s|asm|m)$/i.test(child);
        if (nativeFile) vendor.nativeFiles.push(child);
        // A direct input under a directory literally named "vendor" may
        // still belong to a native build. Never pass it to product lint.
        const direct = path === vendor.path && /(?:^|\/)vendor$/.test(path) && nativeFile;
        if (direct && tracked === undefined) tracked = trackedPaths(root);
        const item = { path: child, vendor, nativeFile, direct,
          tracked: direct ? tracked?.has(child) : undefined, fallback: !output && (nativeTree || kernel) };
        if (direct) deferred.push(item);
        else yield item;
      } else if (!ambiguous && CONFIG_TYPES.build.test(child) &&
          (TOOLING_DIRS.has(child.split("/", 1)[0].toLowerCase()) || NON_PRODUCT_PATH_RE.test(child))) {
        // A product can explicitly include a tool's build rules. Follow
        // those rules without treating the rest of the tool as a service.
        fragments.set(child, { path: child, standalone: true });
      } else if (BUILD_FRAGMENT.test(child) && !sourceLanguage(child) && !configTypes.some(([, p]) => p.test(child))) {
        fragments.set(child, { path: child, ambiguous });
      } else if (ambiguous || UTILITY.test(child)) {
        if (ambiguous && tracked === undefined) tracked = trackedPaths(root);
        deferred.push({
          path: child, ambiguous, tracked: ambiguous ? tracked?.has(child) : undefined,
          goBuild: goModule && !output && /(?:^|\/)build\/.*\.go$/.test(child) && !/(?:^|\/)target\//.test(child),
          fallback: !output && (nativeTree || kernel),
        });
      } else {
        const testHelper = goTests && /^(?:make|generate)tests?\.[cm]?js$/i.test(entry.name);
        yield { path: child, testAsset: goTestsOnly || testHelper };
      }
    }
  }
  // Read ordinary product files first. Literal references in their build
  // files and explicit workspace membership can disambiguate these paths.
  for (const entry of deferred) if (CONFIG_TYPES.build.test(entry.path)) yield entry;
  // Parsing a fragment can append more literal includes. Resolve only against
  // regular files already inventoried and read each at most once, even in cycles.
  for (const candidates of includes) {
    const path = candidates.find(p => buildPaths.has(p) || fragments.has(p));
    const entry = fragments.get(path);
    if (!entry || entry.fragment) continue;
    entry.fragment = true;
    yield entry;
  }
  for (const entry of fragments.values()) {
    if (entry.fragment) continue;
    if (entry.standalone) yield entry;
    else skipped.push({ path: entry.path, reason: entry.ambiguous ? "ignored" : "unsupported" });
  }
  for (const entry of deferred) if (!CONFIG_TYPES.build.test(entry.path)) yield entry;
}

function scriptExclusion(path, text, embedded, testAsset) {
  if (/(^|\/)testdata\//i.test(path) || testAsset) return "test-data";
  if (/(^|\/)(?:deps|third[_-]party|vendor)\//i.test(path) ||
      /^\s*(?:\/\*+|\/\/)[^\n]{0,160}\b[\w.-]+(?:\.js)?\s+v?\d+\.\d+[^\n]{0,160}https?:\/\//i.test(text.slice(0, 512))) return "vendored";
  if (/\.min\.[cm]?js$/i.test(path)) return "minified";
  if (embedded.has(path) || embedded.has(posix.join(posix.dirname(path), "*" + posix.extname(path)))) return "go-embed";
  if (/\.[cm]?js$/i.test(path) && text.length > 200) {
    const lines = text.split("\n");
    if (text.length / lines.length > 200 || lines.some(line => line.length > 500)) return "minified";
  }
}

// Each supported file is read once. Callers retain matches and metadata, never
// the combined source tree. Read failures must not count as negative evidence.
export function scanInputs(root, analyze, { included = () => false, includes = [], vendorTrees = [], includeVendored = false, includeDependencies = false } = {}) {
  const analyzed = [];
  const skipped = [];
  const buildPaths = new Set(), embedded = new Set();
  const scriptExclusions = [];
  for (const { path, ambiguous, tracked, fallback, fragment, vendor, nativeFile, direct, goBuild, testAsset } of walk(root, skipped, includes, buildPaths, vendorTrees)) {
    if (includeDependencies && path.endsWith("/.gitmodules")) {
      skipped.push({path, reason: "nested-gitmodules-not-owner"});
      continue;
    }
    const buildInput = direct && (tracked || included(path, true, tracked === false) || (tracked == null && fallback));
    const language = sourceLanguage(path);
    const isVendorModules = includeDependencies && path === vendorModulesPath;
    const vendorMarker = includeDependencies && vendor &&
      /(?:^|\/)(?:contrib|third[_-]?party|deps|vendor)\//i.test(vendor.path) &&
      posix.dirname(path) === vendor.path && /^(?:README|LICENSE)(?:\.[\w.-]+)?$/i.test(posix.basename(path));
    if (vendor && !vendorMarker && !isVendorModules && language !== "Node/TS" && !buildInput && !(includeVendored && nativeFile)) {
      skipped.push({ path, reason: direct && tracked === false ? "ignored" : "vendored" });
      continue;
    }
    const types = new Set();
    for (const [type, pattern] of configTypes) if (pattern.test(path)) types.add(type);
    if (fragment) types.add("build");
    const candidateMarker = includeDependencies && /(?:^|\/)(?:contrib|third[_-]?party|deps|vendor)\/[^/]+$/i.test(posix.dirname(path)) &&
      /^(?:README|LICENSE)(?:\.[\w.-]+)?$/i.test(posix.basename(path));
    if (includeDependencies && (isVendorModules || vendorMarker || candidateMarker || path === ".gitmodules" ||
        dependencyManifestPath.test(path) || dependencyPinPath.test(path) || isSetupDeclaration(path))) types.add("dependency");
    const native = types.has("build") || /\.(c|h|cc|cpp|cxx|hpp|hxx|hh|inl|s|asm|m)$/i.test(path);
    const helper = UTILITY.test(path);
    const explicit = fragment || (goBuild && tracked !== false) || ((ambiguous || helper) && included(path, native, tracked === false));
    if (ambiguous && !vendorMarker && !isVendorModules && !(tracked || explicit || (tracked == null && fallback && native))) {
      skipped.push({ path, reason: "ignored" });
      continue;
    }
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
    const utility = helper && !explicit && !NON_PRODUCT_PATH_RE.test(path);
    // Go test files end in _test.go. A file named test_helper.go may be
    // the only source that declares a normal, imported package.
    const checkPath = language === "Go" ? path.replace(/(^|\/)test_(?=[^/]*\.go$)/, "$1go_") : path;
    const text = data.toString("utf8");
    const reason = language === "Node/TS" && (vendor ? "vendored" : scriptExclusion(path, text, embedded, testAsset));
    if (reason) scriptExclusions.push({ path, reason });
    const tooling = Boolean(reason) || utility || TOOLING_DIRS.has(top) || NON_PRODUCT_PATH_RE.test(checkPath) || (ambiguous && !native && !explicit);
    const product = !tooling && !CI_META_DIRS.has(top) && !types.has("ci");
    if (product && language === "Go") recordEmbeddedAssets(embedded, path, text);
    if ((fragment || product) && types.has("build")) buildPaths.add(path);
    analyze({ path, language, types, product: product && !vendor, tooling, utility, fragment,
      vendor, buildInput, bytes: data, text });
    analyzed.push(path);
  }
  analyzed.sort();
  vendorTrees.sort((a, b) => a.path.localeCompare(b.path));
  for (const tree of vendorTrees) tree.nativeFiles.sort();
  skipped.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { total: analyzed.length + skipped.length, analyzed, skipped, capsApplied: [], ...(scriptExclusions.length ? { scriptExclusions } : {}) };
}

export function describeCoverage({ total, analyzed, skipped }) {
  const reasons = new Map();
  for (const { reason } of skipped) reasons.set(reason, (reasons.get(reason) || 0) + 1);
  const breakdown = Array.from(reasons, ([reason, count]) => `${count} ${reason}`).join(", ");
  const incomplete = reasons.has("unreadable-directory") || reasons.has("revisited-directory");
  return `Analyzed ${analyzed.length} of ${total} ${incomplete ? "known paths" : "files"} (${skipped.length} skipped${breakdown ? `: ${breakdown}` : ""})`;
}
