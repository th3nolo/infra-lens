import { basename, posix, resolve } from "node:path";
import { describeCoverage, scanInputs, sourceGlobs, sourceLanguage } from "./scan-inputs.mjs";
import { nativeModules, parseBuildFile } from "./native-build.mjs";
import { checkNativeCalls } from "./native-checks.mjs";
import { kernelProfile, sourceProfile } from "./source-profile.mjs";
import { controlPattern, createControls, describeControls, inspectControls } from "./control-evidence.mjs";
import { inspectGo, listenerRank } from "./go-evidence.mjs";
import { inspectEntry, scopeControls } from "./scoped-controls.mjs";
import { collectCI } from "./ci-coverage.mjs";
import { identifyScan, sourceRecord } from "./snapshot-identity.mjs";
import { assessObservation, assessmentChecklist } from "./assessment.mjs";
import { beginRevision, captureExcerpts, scanMetadata } from "./scan-provenance.mjs";
import { contactResolver } from "./ownership.mjs";

const { dirname } = posix;
export const VALID_REPO_KINDS = ["service", "mcp-server", "cli", "library", "os-kernel", "unknown"];

const CHECKS = {
  headers: {
    id: "nginx-security-headers", version: 1, severity: "high",
    threshold: "Nginx server or listener detected and no CSP header found in the scanned proxy configuration.",
    limitation: "A downstream service or another proxy may set the header.",
  },
  buffering: {
    id: "nginx-proxy-buffering", version: 1, severity: "medium",
    threshold: "An Nginx proxy_pass directive was found and no proxy_buffering off setting was detected.",
    limitation: "The scan does not establish whether this route uses streaming.",
  },
  docker: {
    id: "docker-ci", version: 2, severity: "medium",
    threshold: "No resolved build mapping for one or more Dockerfiles in the owning CI workflows.",
    limitation: "Actions, scripts, dynamic inputs and external jobs may be outside this analysis. Configuration cannot establish a successful run.",
  },
  iac: {
    id: "iac", version: 1, severity: "high",
    threshold: "Service checks enabled and zero supported infrastructure manifests detected.",
    limitation: "Deployment manifests may live in another repository.",
  },
  otel: {
    id: "observability-otel", version: 3, severity: "medium",
    threshold: "No unconditional instrumentation setup linked to this entry point.",
    limitation: "Startup hooks, runtime agents and dynamically loaded controls may be outside the scan.",
  },
  rateLimit: {
    id: "rate-limiting", version: 3, severity: "high",
    threshold: "Unresolved request paths or activation conditions for rate limiting.",
    limitation: "Static attachment does not prove live enforcement. Edge policy or unsupported framework wiring can be outside the scan.",
  },
};

// Scoped request checks only have negative evidence for supported languages.
// Go calls can configure background traffic as well as request handling.
function requestLimitSkip(language) {
  if (language === "Go") return "Go limiter inventory only. Request-path enforcement requires verification.";
  if (["Node/TS", "Python", "Rust", "Java/JVM"].includes(language)) return null;
  return "Request-limit detection does not cover " + (language || "an unresolved entry language") + ".";
}

const SERVER_FRAMEWORK_DEPS = new Set([
  "express", "fastify", "hono", "koa", "@nestjs/core", "@hapi/hapi",
  "fastapi", "uvicorn", "gunicorn", "flask", "django", "starlette", "sanic", "litestar",
  "axum", "actix-web", "warp", "tonic", "rocket", "poem",
  "spring-boot-starter-web", "spring-boot-starter-webflux",
]);

function normalizeDepName(raw) {
  return String(raw || "").trim().split(/[=<>!~;[\s]/)[0].trim().toLowerCase();
}

function parseTomlSection(text, sectionHeader) {
  const escaped = sectionHeader.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lines = String(text || "").split(/\r?\n/);
  const out = [];
  let inSection = false;
  const headerRe = new RegExp(`^\\s*\\[${escaped}\\]\\s*(#.*)?$`);
  for (const line of lines) {
    if (/^[ \t]*\[/.test(line)) {
      inSection = headerRe.test(line);
      continue;
    }
    if (inSection) out.push(line);
  }
  return out.join("\n");
}

function parseTomlStringValue(sectionText, key) {
  const re = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, "m");
  const m = String(sectionText || "").match(re);
  return m ? m[1].trim() : null;
}

function parseTomlStringArray(sectionText, key) {
  const re = new RegExp(`^\\s*${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, "m");
  const m = String(sectionText || "").match(re);
  if (!m) return [];
  const items = [];
  for (const hit of m[1].matchAll(/["']([^"']+)["']/g)) {
    items.push(hit[1].trim());
  }
  return items;
}

function parseTomlKeys(sectionText) {
  const keys = [];
  for (const line of String(sectionText || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
    if (!clean) continue;
    const m = clean.match(/^["']?([A-Za-z0-9._-]+)["']?\s*=/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function parseManifest(relPath, text, repoName = "app") {
  const base = basename(relPath);
  const dir = dirname(relPath).replace(/\\/g, "/");
  const normDir = dir === "" ? "." : dir;

  if (base.toLowerCase() === "package.json") {
    try {
      const pkg = JSON.parse(text);
      const binList = typeof pkg.bin === "string"
        ? [pkg.name || "cli"]
        : (pkg.bin && typeof pkg.bin === "object")
          ? Object.keys(pkg.bin)
          : [];
      const workspaces = Array.isArray(pkg.workspaces)
        ? pkg.workspaces
        : (pkg.workspaces && Array.isArray(pkg.workspaces.packages))
          ? pkg.workspaces.packages
          : [];
      return {
        ecosystem: "node",
        manifestFile: relPath,
        dir: normDir,
        name: pkg.name ? String(pkg.name).trim() : null,
        bin: binList,
        main: pkg.main || pkg.module || null,
        workspaces,
        isRoot: normDir === ".",
        isPrivate: Boolean(pkg.private),
        owner: typeof pkg.owner === "string" ? pkg.owner.trim() : undefined,
        deps: Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }),
        prodDeps: Object.keys(pkg.dependencies || {}),
      };
    } catch {
      return null;
    }
  }

  if (base.toLowerCase() === "pyproject.toml") {
    const projSec = parseTomlSection(text, "project");
    const poetrySec = parseTomlSection(text, "tool.poetry");
    const scriptsSec = parseTomlSection(text, "project.scripts");
    const poetryScriptsSec = parseTomlSection(text, "tool.poetry.scripts");
    const uvWsSec = parseTomlSection(text, "tool.uv.workspace");
    const setuptoolsSec = parseTomlSection(text, "tool.setuptools.packages");
    const name = parseTomlStringValue(projSec, "name") || parseTomlStringValue(poetrySec, "name");
    const bin = [...new Set([...parseTomlKeys(scriptsSec), ...parseTomlKeys(poetryScriptsSec)])];
    const workspaces = parseTomlStringArray(uvWsSec, "members");
    const packages = parseTomlStringArray(setuptoolsSec, "include");
    return {
      ecosystem: "python",
      manifestFile: relPath,
      dir: normDir,
      name,
      bin,
      main: packages[0] || null,
      workspaces,
      isRoot: normDir === ".",
      isPrivate: false,
      deps: parseTomlStringArray(projSec, "dependencies"),
    };
  }

  if (base.toLowerCase() === "setup.py") {
    const nameMatch = text.match(/\bname\s*=\s*["']([^"']+)["']/);
    const hasScripts = /console_scripts/i.test(text);
    const scriptHits = [...text.matchAll(/["']([A-Za-z0-9._-]+)\s*=\s*[^"']+["']/g)].map((m) => m[1]);
    return {
      ecosystem: "python",
      manifestFile: relPath,
      dir: normDir,
      name: nameMatch ? nameMatch[1].trim() : null,
      bin: hasScripts ? (scriptHits.length ? scriptHits : ["console_script"]) : [],
      main: null,
      workspaces: [],
      isRoot: normDir === ".",
      isPrivate: false,
      deps: [],
    };
  }

  if (base.toLowerCase() === "cargo.toml") {
    const pkgSec = parseTomlSection(text, "package");
    const wsSec = parseTomlSection(text, "workspace");
    const depSec = parseTomlSection(text, "dependencies");
    const name = parseTomlStringValue(pkgSec, "name");
    const hasBin = /\[\[bin\]\]/i.test(text);
    const workspaces = parseTomlStringArray(wsSec, "members");
    return {
      ecosystem: "rust",
      manifestFile: relPath,
      dir: normDir,
      name,
      bin: hasBin ? [name || "bin"] : [],
      main: null,
      workspaces,
      isRoot: normDir === ".",
      isPrivate: false,
      deps: parseTomlKeys(depSec),
    };
  }

  if (base.toLowerCase() === "go.mod") {
    const modMatch = text.match(/^[ \t]*module\s+(\S+)/m);
    const modPath = modMatch ? modMatch[1].trim() : null;
    const shortName = modPath ? modPath.split("/").pop() : null;
    const goDeps = [];
    for (const m of text.matchAll(/^[ \t]*(?:require\s+)?([a-z0-9.-]+\/[A-Za-z0-9._/-]+)\s+v\d/gm)) {
      goDeps.push(m[1]);
    }
    return {
      ecosystem: "go",
      manifestFile: relPath,
      dir: normDir,
      name: shortName || modPath,
      bin: [],
      main: modPath,
      workspaces: [],
      isRoot: normDir === ".",
      isPrivate: false,
      deps: goDeps,
    };
  }

  if (/\.(csproj|fsproj)$/i.test(base)) {
    const pkgId = text.match(/<PackageId>([^<]+)<\/PackageId>/i)?.[1]?.trim();
    const asmName = text.match(/<AssemblyName>([^<]+)<\/AssemblyName>/i)?.[1]?.trim();
    const outType = text.match(/<OutputType>([^<]+)<\/OutputType>/i)?.[1]?.trim();
    return {
      ecosystem: "dotnet",
      manifestFile: relPath,
      dir: normDir,
      name: pkgId || asmName || base.replace(/\.(csproj|fsproj)$/i, ""),
      bin: /^exe$/i.test(outType || "") ? [pkgId || asmName || base] : [],
      main: null,
      workspaces: [],
      isRoot: normDir === ".",
      isPrivate: false,
      deps: [],
    };
  }

  if (base.toLowerCase() === "pom.xml") {
    const clean = text.replace(/<parent>[\s\S]*?<\/parent>/gi, "");
    const art = clean.match(/<artifactId>([^<]+)<\/artifactId>/i)?.[1]?.trim() || null;
    return {
      ecosystem: "java",
      manifestFile: relPath,
      dir: normDir,
      name: art,
      bin: [],
      main: null,
      workspaces: [],
      isRoot: normDir === ".",
      isPrivate: false,
      deps: [],
    };
  }

  if (/^requirements.*\.txt$/i.test(base)) {
    const deps = [];
    for (const rawLine of String(text || "").split(/\r?\n/)) {
      const clean = rawLine.replace(/#.*$/, "").trim();
      if (!clean || clean.startsWith("-")) continue;
      const pkg = clean.split(/[=<>!~;[\s]/)[0].trim();
      if (pkg) deps.push(pkg);
    }
    return {
      ecosystem: "python",
      manifestFile: relPath,
      dir: normDir,
      name: normDir === "." ? repoName : basename(normDir),
      bin: [],
      main: null,
      workspaces: [],
      isRoot: normDir === ".",
      isPrivate: false,
      deps,
      requirementsOnly: true,
    };
  }

  if (base.toLowerCase() === "pipfile") {
    const pkgSec = parseTomlSection(text, "packages");
    const deps = parseTomlKeys(pkgSec);
    return {
      ecosystem: "python",
      manifestFile: relPath,
      dir: normDir,
      name: normDir === "." ? repoName : basename(normDir),
      bin: [],
      main: null,
      workspaces: [],
      isRoot: normDir === ".",
      isPrivate: false,
      deps,
      requirementsOnly: true,
    };
  }

  return null;
}

function parsePnpmWorkspaces(text) {
  const out = [];
  let inPkgs = false;
  for (const line of String(text || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "");
    if (/^[ \t]*packages\s*:\s*$/.test(clean)) { inPkgs = true; continue; }
    if (inPkgs && /^\S/.test(clean) && clean.trim()) { inPkgs = false; continue; }
    if (inPkgs) {
      const m = clean.match(/^[ \t]*-\s*["']?([^"'\s]+)["']?/);
      if (m && !m[1].startsWith("!")) out.push(m[1].replace(/\/+$/, ""));
    }
  }
  return out;
}

function globMatchesDir(pattern, dirPath) {
  const normPat = String(pattern || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const normDir = String(dirPath || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!normPat || !normDir || normDir === ".") return false;
  const escaped = normPat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "__DOUBLE__").replace(/\*/g, "[^/]+").replace(/__DOUBLE__/g, ".*");
  return new RegExp(`^${escaped}$`).test(normDir);
}

function slugify(str) {
  return String(str || "app").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "app";
}

function trunc(str, max) {
  const s = String(str || "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/**
 * Generates clean orthogonal non-overlapping pts/lx/ly between two nodes in different columns.
 */
function buildOrthogonalEdge(fromNode, toNode, label, flows, provenance, laneIdx = 0, totalLanes = 1) {
  const yStart = Math.round(fromNode.y + fromNode.h * ((laneIdx + 1) / (totalLanes + 1)));
  const yEnd = Math.round(toNode.y + toNode.h * 0.5);
  const xStart = fromNode.x + fromNode.w;
  const xEnd = toNode.x;
  const xMid = Math.round(xStart + (xEnd - xStart) * (0.42 + (laneIdx % 3) * 0.08));
  const pts = yStart === yEnd
    ? [[xStart, yStart], [xEnd, yEnd]]
    : [[xStart, yStart], [xMid, yStart], [xMid, yEnd], [xEnd, yEnd]];
  const lx = Math.round((xStart + xEnd) / 2);
  const ly = Math.round((yStart + yEnd) / 2) - 12;
  return { from: fromNode.id, to: toNode.id, label: trunc(label, 22), flows, ...provenance, pts, lx, ly };
}

// Match the input as a whole but keep only the line that supplied the signal.
function firstMatch(file, text, pattern) {
  const hit = pattern.exec(text);
  if (!hit) return null;
  const index = hit.index + hit[0].length - hit[0].trimStart().length;
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  const detail = text.slice(start, end < 0 ? text.length : end).trim().slice(0, 140);
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return { file, line, detail };
}

const DATA_PATTERNS = {
  Pg: /"pg"|postgres|drizzle-orm\/(node-postgres|postgres-js)|provider\s*=\s*["']postgresql["']|psycopg|asyncpg|pgx|npgsql|org\.postgresql/i,
  Mysql: /mysql2|pymysql|go-sql-driver\/mysql|MySqlConnector|mysql-connector|provider\s*=\s*["']mysql["']/i,
  SqlServer: /mssql|Microsoft\.Data\.SqlClient|pyodbc|azuresql|sqlserver|Microsoft\.Sql\/servers/i,
  Dynamo: /dynamodb|AWS::DynamoDB|aws_dynamodb_table/i,
  Mongo: /mongoose|pymongo|mongodb|mongo-driver/i,
  // A repository, package or label can be named "redis" with no cache.
  Redis: /\b(?:ioredis|bullmq|go-redis|StackExchange\.Redis|spring-boot-starter-data-redis|jedis|lettuce-core)\b|\b(?:rediss?|valkeys?):\/\/|\bimage:\s*["']?(?:[\w.:/-]+\/)?(?:redis|valkey)(?=[:@"'\s]|$)/im,
  Sqs: /client-sqs|AWS::SQS|aws_sqs_queue|\bsqs\b/i,
  Kafka: /kafkajs|confluent-kafka|sarama|spring-kafka|Confluent\.Kafka|rdkafka|strimzi/i,
  ServiceBus: /@azure\/service-bus|Azure\.Messaging\.ServiceBus|azure-servicebus|Microsoft\.ServiceBus/i,
  Rabbit: /amqplib|pika|rabbitmq|MassTransit\.RabbitMQ/i,
};

// Only direct, known runtime packages can anchor a Node.js declaration.
// Substring matches such as redis-mock or postgres-fixtures are ambiguous.
const NODE_DRIVERS = {
  Pg: ["pg", "postgres", "pg-native", "pg-promise", "@neondatabase/serverless", "@vercel/postgres"],
  Mysql: ["mysql", "mysql2", "mariadb"],
  SqlServer: ["mssql", "tedious"],
  Dynamo: ["@aws-sdk/client-dynamodb", "@aws-sdk/lib-dynamodb", "dynamodb"],
  Mongo: ["mongoose", "mongodb"],
  Redis: ["ioredis", "redis", "@redis/client", "bullmq", "iovalkey"],
  Sqs: ["@aws-sdk/client-sqs", "sqs"],
  Kafka: ["kafkajs", "node-rdkafka", "@confluentinc/kafka-javascript"],
  ServiceBus: ["@azure/service-bus"],
  Rabbit: ["amqplib", "rabbitmq-client"],
};

// Ignore comments without changing physical line numbers or quoted values.
// These are configuration signals, not proof of a live connection.
function configurationText(text, types) {
  // Nginx uses # comments. The slashes in a proxy URL or include glob are data.
  const trivia = types?.has("nginx")
    ? /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|(?<!\S)#[^\n]*/g
    : /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)|(?:#|(?<!:)\/\/)[^\n]*/g;
  return text.replace(trivia, token => /^["']/.test(token) ? token : token.replace(/[^\n]/g, " "));
}

// JSON.parse already verified this manifest. Only a direct key of its
// top-level dependencies object can supply a citation. A mention in a
// description, script or devDependency is not a declaration.
function nodeDependencyLines(text) {
  const lines = new Map();
  let depth = 0, dependencies = false, line = 1;
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]\n]/g)) {
    const value = token[0];
    if (value === "\n") line++;
    else if (value === "{" || value === "[") depth++;
    else if (value === "}" || value === "]") depth--;
    else if (depth <= 2 && /^\s*:/.test(text.slice(token.index + value.length))) {
      const key = JSON.parse(value);
      if (depth === 1) {
        dependencies = key === "dependencies";
        if (dependencies) lines.clear();
      } else if (depth === 2 && dependencies) lines.set(key, line);
    }
  }
  return lines;
}

function declaration(file, line, kind, excerpts) {
  return { file, line, kind, excerpt: null, ...excerpts.get(file + ":" + line) };
}

const serverLangChecks = [
  {
    ext: /\.(ts|tsx|js|mjs|cjs)$/i,
    re: /(?:from|require\s*\()\s*["'](?:express|fastify|hono|koa|@nestjs\/core|@hapi\/hapi)["']|\b(?:https?\.createServer|Deno\.serve|Bun\.serve)\s*\(/i,
  },
  {
    ext: /\.py$/i,
    re: /^[ \t]*(?:from\s+(?:fastapi|flask|django|starlette|uvicorn|sanic|litestar)\b|import\s+(?:fastapi|flask|uvicorn|sanic|litestar)\b)|\buvicorn\.run\s*\(/im,
  },
  {
    ext: /\.rs$/i,
    re: /^[ \t]*use\s+(?:axum|actix_web|warp|tonic|rocket|poem)\b|\b(?:axum|actix_web|warp|tonic)::/im,
  },
  {
    ext: /\.(java|kt)$/i,
    re: /@SpringBootApplication\b|\bimport\s+org\.springframework\.boot\b/i,
  },
  {
    ext: /\.cs$/i,
    re: /\bWebApplication\.CreateBuilder\s*\(|\bUseStartup</i,
  },
];
const mcpPattern = /@modelcontextprotocol\/sdk|\bFastMCP\s*\(|(?:from|import)\s+mcp\.server|\bStdioServerTransport\b|method\s*===?\s*["']tools\/list["']/i;
const nonLoopbackBindPattern = /(?:bind|listen|host)\s*[:=(]\s*["']?(?:0\.0\.0\.0|::)["']?|--host\s+0\.0\.0\.0/i;
const loopbackBindPattern = /(?:127\.0\.0\.1|localhost|::1)/i;

function findServer(path, text) {
  const check = serverLangChecks.find(({ ext }) => ext.test(path));
  if (!check || !check.re.test(text)) return null;
  // Remove comments while preserving quoted import names and line numbers.
  const trivia = path.endsWith(".py")
    ? /"[^"\n]*"|'[^'\n]*'|#[^\n]*/g
    : /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
  const code = text.replace(trivia, (token) => {
    // Keep framework module names, but discard text such as "http.createServer()".
    if (/^["'][\w@./-]+["']$/.test(token)) return token;
    return token.replace(/[^\n]/g, " ");
  });
  return firstMatch(path, code, check.re);
}

function collectEvidence(root, name, revision, includeExcerpts) {
  const excerpts = new Map();
  const ownerFiles = new Map();
  const dataDeclarations = new Map();
  const servers = [], goListeners = [], embeddedStores = [], requestBounds = [], goLimiters = [];
  const sourceFiles = [];
  const nativeSources = [];
  const nativeFindings = [];
  const builds = [];
  const manifests = [];
  const utilities = new Map();
  const workspaces = [];
  const nativeInputs = new Set();
  const includes = [];
  let versionedMakefile = false;
  function recordBuild(path, text, bytes) {
    if (path === "Makefile") {
      versionedMakefile = ["VERSION", "PATCHLEVEL", "SUBLEVEL"].every(key =>
        new RegExp("^" + key + "[ \\t]*=[ \\t]*\\d+[ \\t]*(?:#.*)?$", "m").test(text));
    }
    const build = parseBuildFile(path, text);
    if (includeExcerpts && build.refs.length) {
      // References are in physical line order, including continuations.
      captureExcerpts(excerpts, bytes, build.refs.map(ref => ({
        file: path, line: Number(ref.file.slice(path.length + 1)),
      })), false);
    }
    builds.push(build);
    for (const { rooted, kind, target } of build.refs) {
      const base = rooted || kind === "source" ? "." : build.dir;
      const input = posix.join(base, target);
      if (kind === "source" || kind === "rsource" || kind === "include") {
        includes.push(kind === "include" && !rooted ? [posix.normalize(target), input] : [input]);
      }
      if (/(^|\/)(utils?|build|target|vendor)(\/|$)/i.test(input)) {
        nativeInputs.add(kind.startsWith("subdir-") && !input.endsWith("/") ? input + "/" : input);
      }
    }
  }
  function explicitlyIncluded(path, native, untracked) {
    if (native && nativeInputs.has(path)) return true;
    if (/\.(c|cc|cpp|cxx|s|asm|m)$/i.test(path) && nativeInputs.has(path.replace(/\.[^.]+$/, ".o"))) return true;
    if (untracked) return false;
    for (let dir = dirname(path); dir !== "."; dir = dirname(dir)) {
      if (native && nativeInputs.has(dir + "/")) return true;
      if (workspaces.some(pattern => globMatchesDir(pattern, dir))) return true;
    }
    return false;
  }
  const signals = {};
  const signalFiles = { kms: [], otel: [], rateLimit: [] };
  const controls = createControls();
  const entries = [];
  const ci = collectCI();
  const inventory = Object.create(null);
  const sourceCounts = new Map();
  const byType = {};
  const dataFiles = {};
  let searched = 0;
  let checkedNativeSources = false;
  let rootNamesHaveMcp = false;

  const coverage = scanInputs(root, ({ path, language, types, product, tooling, utility, fragment, text, bytes }) => {
    revision?.check(path, bytes);
    inventory[path] = sourceRecord(bytes);
    if (types.has("codeowners")) {
      ownerFiles.set(path, bytes.length < 3 * 1024 * 1024 ? text : "");
      return;
    }
    if (fragment) return recordBuild(path, text, bytes);
    const config = types.has("build") || !types.size ? text : configurationText(text, types);
    let sourceCode;
    const record = (key) => (byType[key] ??= []).push(path);
    const hit = (key, pattern) => {
      if (signals[key]) return;
      // On large source trees only strip comments if there is a candidate.
      if (language && !pattern.test(text)) return;
      const match = firstMatch(path, language ? (sourceCode ??= configurationText(text)) : config, pattern);
      signals[key] = match;
      if (includeExcerpts && match && ["nginxServer", "proxyPass", "dockerFrom", "ciJobs"].includes(key)) {
        captureExcerpts(excerpts, bytes, [match]);
      }
    };
    if (NATIVE_LANGUAGES.has(language) && language !== "Assembly") {
      checkedNativeSources = true;
      const sites = checkNativeCalls(path, text);
      if (includeExcerpts && sites.length) captureExcerpts(excerpts, bytes, sites.map(f => f.evidence));
      for (const finding of sites) nativeFindings.push(finding);
    }
    ci.inspect(path, text, types);
    if (types.has("ci") && !tooling && /^(?:\.github\/|\.gitea\/|\.gitlab-ci\.|\.circleci\/|azure-pipelines\.|bitbucket-pipelines\.)/.test(path)) {
      record("ci");
      hit("ciJobs", /^[ \t]*(jobs|stages|steps|script)\s*:/im);
      if (includeExcerpts) {
        const locations = text.split("\n").flatMap((line, i) =>
          /docker|image|build|container|skaffold/i.test(line) ? [{ file: path, line: i + 1 }] : []);
        captureExcerpts(excerpts, bytes, locations);
      }
    }
    // An auxiliary package is inventory only. Its clients and deployment
    // files cannot describe the application that ships beside it.
    if (utility && types.has("manifest")) {
      const m = parseManifest(path, text, name);
      if (m && !utilities.has(m.dir)) {
        utilities.set(m.dir, { name: m.name || basename(m.dir), location: m.dir, manifest: path, tooling: true });
      }
    }
    const kubernetes = types.has("yaml") && /^[ \t]*kind:\s*(Deployment|StatefulSet|Ingress|Service|VirtualService|HorizontalPodAutoscaler|Gateway)\b/im.test(config);
    if (!product) return;
    searched++;
    const manifest = types.has("manifest") ? parseManifest(path, text, name) : null;
    if (manifest?.isRoot && [manifest.name, ...(manifest.bin || [])].some(s => /\bmcp\b/i.test(s))) rootNamesHaveMcp = true;
    const local = createControls();
    const go = language === "Go" && inspectGo(path, text);
    if (go) {
      goListeners.push(...go.listeners);
      embeddedStores.push(...go.stores);
      requestBounds.push(...go.bounds);
      goLimiters.push(...go.rates);
      if (go.rates.length) {
        local.rateLimit = go.rates.find(r => r.status === "configured") || go.rates[0];
        signalFiles.rateLimit.push(path);
      }
    }
    inspectControls(local, signalFiles, {
      path, language, types, text, dependencies: manifest?.prodDeps ?? manifest?.deps,
    });
    for (const [key, found] of Object.entries(local)) {
      if (found.file && (controls[key].status === "not-detected" ||
        (found.status === "configured" && controls[key].status === "declared"))) controls[key] = found;
    }
    const server = go ? go.listeners.filter(h => h.role === "application")
      .sort((a, b) => listenerRank(b) - listenerRank(a))[0] : language && findServer(path, text);
    const entry = inspectEntry(path, text, language, types, local, server);
    if (entry) entries.push(entry);
    for (const type of types) record(type);
    if (language) {
      sourceFiles.push(path);
      for (let dir = dirname(path); ; dir = dirname(dir)) {
        sourceCounts.set(dir, (sourceCounts.get(dir) || 0) + 1);
        if (dir === ".") break;
      }
      if (NATIVE_LANGUAGES.has(language)) nativeSources.push(path);
      if (server) servers.push(server);
      if (language === "Rust") hit("tcp", /\bTcpListener::bind\s*\(/);
      hit("mcp", mcpPattern);
      hit("nonLoopback", nonLoopbackBindPattern);
      hit("loopback", loopbackBindPattern);
      // Only the root-name fallback consumes this signal. scanInputs visits
      // root files before subdirectories, so a root source may precede its
      // manifest. Do not treat C headers or helper names as transports.
      if (rootNamesHaveMcp || !path.includes("/")) hit("stdio", /jsonrpc|\bstdio\b(?!\.h\b)|tools\/list/i);
    }
    if (manifest) {
      manifests.push({ ...manifest, mcp: firstMatch(path, config, mcpPattern) });
      if (manifest.isRoot) workspaces.push(...(manifest.workspaces || []));
    }
    if (types.has("build")) recordBuild(path, text, bytes);
    if (types.has("workspace")) workspaces.push(...parsePnpmWorkspaces(text));
    if (types.has("docker")) {
      hit("dockerFrom", /^[ \t]*FROM\s+/im);
      hit("nginxImage", /nginx/i);
    }
    if (types.has("nginx")) {
      hit("bufferingOff", /proxy_buffering\s+off/i);
      hit("nginxServer", /^[ \t]*server\s*\{|listen\s+\d+/im);
      hit("proxyPass", /proxy_pass\s+/i);
    }
    if (types.has("nginx") || types.has("traefik") || types.has("caddy") || types.has("envoy")) {
      hit("csp", /Content-Security-Policy/i);
    }
    const cloudformation = types.has("sam") && /AWSTemplateFormatVersion|AWS::Serverless|provider:\s*\n\s*name:\s*aws/i.test(config);
    if (cloudformation) record("cloudformation");
    if (kubernetes) record("kubernetes");
    if (kubernetes || types.has("compose")) {
      hit("traefik", /traefik/i);
      hit("caddy", /caddy/i);
    }
    const iac = kubernetes || cloudformation || ["terraform", "cdk", "bicep", "pulumi", "helm", "kustomize"].some((type) => types.has(type));
    if (iac) hit("istio", /istio|VirtualService|envoy/i);
    if (iac || types.has("compose") || types.has("manifest") || types.has("nginx") || types.has("traefik") || types.has("caddy") || types.has("envoy")) {
      const npm = manifest?.ecosystem === "node";
      const deps = npm ? manifest.prodDeps : null;
      const lines = deps?.length ? nodeDependencyLines(text) : null;
      for (const [key, pattern] of Object.entries(DATA_PATTERNS)) {
        const dep = deps?.find(name => NODE_DRIVERS[key].includes(name));
        const cacheDriver = key === "Redis" && (manifest?.deps?.some(d => /^(redis|valkey)$/i.test(normalizeDepName(d))) ||
          (/requirements[^/]*\.txt$/i.test(path) && /^\s*(?:redis|valkey)(?=[\s\[=<>~!]|$)/im.test(config)));
        if (npm ? !dep : !cacheDriver && !pattern.test(config)) continue;
        (dataFiles[key] ??= []).push(path);
        const line = dep && lines?.get(dep);
        if (line) {
          if (includeExcerpts) captureExcerpts(excerpts, bytes, [{ file: path, line }], false);
          dataDeclarations.set(path + ":" + key, {
            ...declaration(path, line, "manifest", excerpts),
            limitation: "Driver declaration only. Runtime connectivity is unverified.",
          });
        }
      }
    }
  }, { included: explicitlyIncluded, includes });
  return {
    coverage, excerpts, sourceFiles, nativeSources, nativeFindings, builds, manifests, workspaces, signals, signalFiles, controls, entries, ci, inventory,
    versionedMakefile, sourceCounts, byType, dataFiles, searched, checkedNativeSources, servers, utilities, dataDeclarations, ownerFiles, rootNamesHaveMcp,
    goListeners, embeddedStores, requestBounds, goLimiters,
  };
}

// Group source paths by role without asserting an unobserved call chain.
const LAYERS = [
  ["auth-mw", "Auth & Middleware", /^(middleware|middlewares|auth|guards|interceptors|security)$/i],
  ["api-router", "Routes & Controllers", /^(routes|router|controllers|handlers|endpoints|api|cmd)$/i],
  ["domain-services", "Domain Services", /^(services|domain|usecases|internal)$/i],
  ["bg-workers", "Workers & Jobs", /^(workers|jobs|queues|consumers|cron|tasks)$/i],
  ["data-repo", "Data & Repositories", /^(db|database|repositories|repos|models|prisma|drizzle|migrations|schemas|dao|store)$/i],
];

function serviceInternals(app, owner, paths, server, ingress, contact) {
  const layers = new Map();
  for (const path of paths) {
    const relative = owner.dir === "." ? path : path.slice(owner.dir.length + 1);
    const dirs = dirname(relative).split("/").reverse();
    for (const dir of dirs) {
      const layer = LAYERS.find(([, , pattern]) => pattern.test(dir));
      if (!layer) continue;
      const files = layers.get(layer[0]) || [];
      files.push(path);
      layers.set(layer[0], files);
      break;
    }
  }
  const missing = LAYERS.filter(([id]) => !layers.has(id)).map(([, label]) => label);
  const height = Math.max(320, layers.size * 120 + 100);
  const entry = {
    id: "server", x: 344, y: 80, w: 196, h: 88,
    ...contact(server.file),
    label: "Server", sub: trunc(server.file, 26), status: "ok", repo: app.repo,
    role: "Server source", tech: sourceLanguage(server.file), files: [server.file],
    notes: `Server signal at ${server.file}:${server.line}.`,
  };
  const external = {
    id: "ext-edge", x: 28, y: 80, w: 168, h: 88, external: true,
    label: "Caller", sub: "External boundary", status: "ok", repo: "cross",
    role: "Incoming request", tech: "HTTP / RPC", files: [server.file],
    notes: "Inferred caller of the detected server.",
  };
  const nodes = [external, entry];
  const edges = [buildOrthogonalEdge(external, entry, "Request", ["browser"], {
    inferred: true, reason: "The detected server entry point implies an external caller.",
  })];
  for (const [id, label] of LAYERS) {
    const files = layers.get(id);
    if (!files) continue;
    const node = {
      id, x: 766, y: 80 + (nodes.length - 2) * 120, w: 208, h: 88,
      ...contact(files),
      label, sub: `${files.length} source file(s)`, status: "ok", repo: app.repo,
      role: label, tech: app.tech, files, notes: "Inferred from the source directory name.",
    };
    edges.push(buildOrthogonalEdge(entry, node, "Source group", ["sources"], {
      inferred: true, reason: "Directory names group sources by role. No call was traced.",
    }, nodes.length - 2, layers.size));
    nodes.push(node);
  }
  const view = {
    id: "current-api", parentEnv: "detected", parentNodeId: app.id, level: "L3",
    title: `${app.label} Internals`, subtitle: "Source groups in the detected server",
    bannerTone: "ok", bannerText: "Source groups are inferred from directory names. Runtime calls were not traced.",
    viewBox: `0 0 1030 ${height}`, nodes, edges,
    zones: [
      { x: 16, y: 18, w: 196, h: height - 36, label: "CALLER" },
      { x: 314, y: 18, w: 702, h: height - 36, label: "SERVICE SOURCES" },
    ],
  };
  app.childViewId = view.id;
  const flow = {
    title: "Server entry", description: "Inferred ingress to the detected server.",
    steps: [
      { step: 1, viewId: "detected", from: ingress.id, to: app.id, label: "Ingress" },
      { step: 2, viewId: view.id, from: external.id, to: entry.id, label: "Request" },
    ],
  };
  return { view, flow, missing };
}

const NATIVE_LANGUAGES = new Set(["C", "C++", "Objective-C", "Assembly"]);
const byOwnership = (a, b) => (b.owned || 0) - (a.owned || 0) || a.dir.localeCompare(b.dir);

// A native build directory owns its object files. It must not claim the
// application routes or middleware that happen to sit under the same path.
function discoverPackages({ manifests, workspaces, byType, sourceFiles }, name) {
  const packages = new Map();
  const named = manifests.filter((m) => m.name);
  const hasWorkspaces = named.some((m) => !m.isRoot && workspaces.some((g) => globMatchesDir(g, m.dir)));
  for (const m of named) {
    if (hasWorkspaces && m.isRoot && m.isPrivate && !m.bin.length) continue;
    const previous = packages.get(m.dir);
    if (previous && m.requirementsOnly) {
      previous.files.push(m.manifestFile);
      continue;
    }
    packages.set(m.dir, {
      dir: m.dir, name: m.name, manifest: m.manifestFile, owner: m.owner, files: [m.manifestFile, ...(previous?.files || [])],
    });
  }
  if (!packages.size) {
    for (const path of [...(byType.manifest || []), ...(byType.docker || [])]) {
      const dir = dirname(path);
      if (dir === "." || /^deploy(\/|$)/i.test(dir)) continue;
      if (!packages.has(dir)) packages.set(dir, { dir, name: basename(dir), manifest: path, files: [], inferred: true });
      packages.get(dir).files.push(path);
    }
  }

  const ownerBySource = new Map();
  const inferred = new Map();
  for (const path of sourceFiles) {
    let dir = dirname(path);
    while (dir !== "." && !packages.has(dir)) dir = dirname(dir);
    let owner = packages.get(dir);
    if (!owner) {
      // In a manifestless app the entry point, routes and data sources may
      // be siblings. Only split common monorepo boundaries here.
      const group = path.match(/^((?:services|apps|packages|cmd|microservices)\/[^/]+)\//i)?.[1] || ".";
      if (!inferred.has(group)) {
        inferred.set(group, { dir: group, name: group === "." ? name : basename(group), files: [], inferred: true });
      }
      owner = inferred.get(group);
      if (!NATIVE_LANGUAGES.has(sourceLanguage(path)) && !owner.files.length) owner.files.push(path);
    }
    owner.owned = (owner.owned || 0) + 1;
    ownerBySource.set(path, owner);
  }
  for (const owner of inferred.values()) {
    if (owner.files.length) packages.set(owner.dir, owner);
  }
  return { packages, ownerBySource };
}

function addBuildModules(packages, modules) {
  for (const mod of modules) {
    const pkg = packages.get(mod.dir);
    if (pkg) {
      Object.assign(pkg, { ...mod, ...pkg, files: [...mod.files, ...pkg.files] });
    } else {
      packages.set(mod.dir, { ...mod, owned: mod.sourceCount, buildOnly: true });
    }
  }
}

/**
 * Scan one repository without running any project code or build commands.
 * Keep source inventory separate from the evidence that can classify a project.
 */
export function scanRepository(repoPath, projectName, orgName, opts = {}) {
  const root = resolve(repoPath);
  const name = projectName || basename(root);
  const org = orgName || "Organization";
  const revision = beginRevision(root);
  const includeExcerpts = opts?.includeExcerpts === true;
  const {
    coverage, excerpts, sourceFiles, nativeSources, nativeFindings, builds, manifests, workspaces, signals, signalFiles, controls, entries, ci, inventory,
    versionedMakefile, sourceCounts, byType, dataFiles, searched, checkedNativeSources, servers, utilities, dataDeclarations, ownerFiles, rootNamesHaveMcp,
    goListeners, embeddedStores, requestBounds, goLimiters,
  } = collectEvidence(root, name, revision, includeExcerpts);
  const contact = contactResolver(ownerFiles);
  const coverageText = describeCoverage(coverage);
  const {
    docker: dockerfiles = [], compose: composeFiles = [], manifest: manifestFiles = [],
    action: actionFiles = [], hook: preCommitHookFiles = [], nginx: nginxFiles = [],
  } = byType;
  const imageCoverage = ci.assess(dockerfiles);
  const ciFiles = imageCoverage.roots;
  const count = (dir) => sourceCounts.get(dir) || 0;
  const rootManifests = manifests.filter((m) => m.isRoot);
  const profile = sourceProfile(coverage.analyzed, sourceFiles, rootManifests.length > 0);
  const { dominant, sample: dominantFile, fields: { stack: stackHint, languageStats, languageStatsAll } } = profile;
  const kernel = kernelProfile(builds, sourceFiles, versionedMakefile);
  // Small packages remain visible in the graph but cannot classify the whole tree.
  const eligible = manifests.filter((m) => m.isRoot || (sourceFiles.length && count(m.dir) >= sourceFiles.length * 0.1))
    .sort((a, b) => Number(b.isRoot) - Number(a.isRoot) || count(b.dir) - count(a.dir));
  const { packages, ownerBySource } = discoverPackages({ manifests, workspaces, byType, sourceFiles }, name);
  const native = nativeModules(nativeSources, builds, name);
  const rootBuild = builds.find((build) => build.dir === "." && (build.refs.length || build.declarations.length));

  const iacKinds = {
    terraform: "Terraform", cdk: "AWS CDK", cloudformation: "SAM/CloudFormation",
    bicep: "Azure Bicep", pulumi: "Pulumi", helm: "Kubernetes/Helm", kustomize: "Kubernetes/Helm", kubernetes: "Kubernetes/Helm",
  };
  const iacKeys = Object.keys(iacKinds).filter((key) => byType[key]?.length);
  const iacTools = [...new Set(iacKeys.map((key) => iacKinds[key]))];
  const usesIac = iacTools.length > 0;
  const isK8s = iacTools.includes("Kubernetes/Helm");
  const usesNginx = Boolean(nginxFiles.length || signals.nginxImage);
  const proxyKind = usesNginx ? "Nginx"
    : byType.envoy || signals.istio ? "Envoy / Istio"
    : byType.traefik || signals.traefik ? "Traefik"
    : byType.caddy || signals.caddy ? "Caddy" : null;

  const httpServerMatch = servers.sort((a, b) =>
    byOwnership(ownerBySource.get(a.file), ownerBySource.get(b.file)) || listenerRank(b) - listenerRank(a) || a.file.localeCompare(b.file))[0];
  let manifestServerHit = null;
  if (!httpServerMatch) {
    for (const m of eligible) {
      const runtimeDeps = m.prodDeps ?? m.deps ?? [];
      const foundDep = runtimeDeps.find(d => SERVER_FRAMEWORK_DEPS.has(normalizeDepName(d)));
      if (foundDep) {
        manifestServerHit = { dep: normalizeDepName(foundDep), file: m.manifestFile };
        break;
      }
    }
  }
  const hasHttpServer = Boolean(httpServerMatch || manifestServerHit);

  const rootHasCliBin = rootManifests.some((m) => m.bin && m.bin.length > 0);
  const hasCliArtifact = rootHasCliBin || actionFiles.length > 0 || preCommitHookFiles.length > 0;
  const mcpHit = eligible.find((m) => m.mcp)?.mcp || signals.mcp;
  const isMcpRepo = mcpHit || (rootNamesHaveMcp && signals.stdio);
  const bindsNonLoopback = Boolean(signals.nonLoopback);
  // Keep in-process persistence separate from external services and avoid
  // inventing a network edge to a library. Retain the import or open site.
  for (const store of embeddedStores) store.component = ownerBySource.get(store.file)?.dir || ".";
  const evidence = {
    controls, goListeners, embeddedStores, requestBounds, goLimiters,
    unresolvedBuildReferences: native.unresolved,
    deployManifest: Boolean(composeFiles.length || isK8s || byType.cloudformation),
    iac: usesIac,
    datastore: Boolean(embeddedStores.length || dataFiles.Pg || dataFiles.Mysql || dataFiles.SqlServer || dataFiles.Dynamo || dataFiles.Mongo),
    httpServer: hasHttpServer,
    ci: ciFiles.length > 0,
    imageCoverage,
    files: {
      ...signalFiles,
      deployManifest: [...composeFiles, ...(byType.kubernetes || []), ...(byType.helm || []), ...(byType.kustomize || []), ...(byType.cloudformation || [])],
      iac: iacKeys.flatMap((key) => byType[key]),
      datastore: [...new Set(["Pg", "Mysql", "SqlServer", "Dynamo", "Mongo"].flatMap(key => dataFiles[key] || []).concat(embeddedStores.map(s => s.file)))],
      httpServer: httpServerMatch ? [`${httpServerMatch.file}:${httpServerMatch.line}`] : manifestServerHit ? [manifestServerHit.file] : [],
      ci: ciFiles,
    },
  };

  let repoKind = "unknown";
  let kindSignal = `insufficient evidence: no manifest, server or CLI signal in ${coverage.total} files`;
  const overrideKind = opts?.kind ? String(opts.kind).trim().toLowerCase() : null;
  if (overrideKind) {
    if (!VALID_REPO_KINDS.includes(overrideKind)) {
      throw new Error(`Invalid --kind "${opts.kind}". Expected one of: ${VALID_REPO_KINDS.join(", ")}`);
    }
    repoKind = overrideKind;
    kindSignal = `Explicit --kind override (${overrideKind})`;
  } else if (kernel?.kind === "os-kernel") {
    repoKind = kernel.kind;
    kindSignal = `${kernel.signal} · ${languageStatsAll.C || 0} C sources analyzed`;
  } else if (isMcpRepo) {
    repoKind = "mcp-server";
    const ev = mcpHit;
    const bindNote = bindsNonLoopback
      ? `non-loopback bind at ${signals.nonLoopback.file}:${signals.nonLoopback.line}`
      : (signals.loopback ? `loopback/stdio only (${signals.loopback.file}:${signals.loopback.line})` : "stdio transport");
    kindSignal = ev ? `MCP server detected at ${ev.file}:${ev.line} (${bindNote})` : `MCP package manifest (${bindNote})`;
  } else if (usesIac || composeFiles.length > 0 || Boolean(proxyKind) || hasHttpServer || signals.tcp) {
    repoKind = "service";
    if (usesIac) kindSignal = `IaC / orchestration detected (${iacTools.join(", ")})`;
    else if (composeFiles.length) kindSignal = `Container service compose detected (${composeFiles[0]})`;
    else if (proxyKind) kindSignal = `Edge proxy detected (${proxyKind})`;
    else if (httpServerMatch) {
      kindSignal = `Network server detected at ${httpServerMatch.file}:${httpServerMatch.line}`;
    } else if (signals.tcp && !manifestServerHit) {
      kindSignal = `TCP listener at ${signals.tcp.file}:${signals.tcp.line}`;
    } else {
      kindSignal = `Server framework dependency "${manifestServerHit.dep}" in ${manifestServerHit.file}`;
    }
  } else if (hasCliArtifact) {
    repoKind = "cli";
    if (rootHasCliBin) {
      const m = rootManifests.find((x) => x.bin.length > 0);
      kindSignal = `CLI entry points (${m.bin.slice(0, 3).join(", ")}) in ${m.manifestFile}`;
    } else if (actionFiles.length) {
      kindSignal = `GitHub Action manifest (${actionFiles[0]})`;
    } else {
      kindSignal = `Pre-commit hook manifest (${preCommitHookFiles[0]})`;
    }
  } else if (eligible.length) {
    repoKind = "library";
    const m = eligible[0];
    kindSignal = sourceFiles.length
      ? `Package manifest ${m.manifestFile} covers ${count(m.dir)} of ${sourceFiles.length} product sources`
      : `Root manifest ${m.manifestFile} · ${profile.scriptCount ? "sources under scripts/ (" + profile.scriptCount + ")" : "no product sources identified"}`;
  } else if (kernel) {
    kindSignal = kernel.signal;
  } else if (rootBuild || dominantFile) {
    repoKind = "library";
    kindSignal = [rootBuild?.path, dominantFile && `${dominant} product sources (${languageStats[dominant]}) including ${dominantFile}`].filter(Boolean).join(" · ");
  }

  const runServiceRules = repoKind === "service" || (repoKind === "mcp-server" && bindsNonLoopback);
  const appliedRules = { applied: [], skipped: [] };
  if (runServiceRules) {
    appliedRules.applied.push("iac", "observability-otel");
  } else {
    const whySkip = repoKind === "mcp-server"
      ? "Skipped for stdio/loopback-only mcp-server (not network-exposed)"
      : `Skipped for repository kind "${repoKind}" (applies to network services only)`;
    appliedRules.skipped.push(
      { rule: "iac", reason: whySkip },
      { rule: "observability-otel", reason: whySkip },
      { rule: "rate-limiting", reason: whySkip },
    );
  }
  if (dockerfiles.length > 0) appliedRules.applied.push("docker-ci");
  if (usesNginx) appliedRules.applied.push(CHECKS.headers.id, CHECKS.buffering.id);

  if (checkedNativeSources) appliedRules.applied.push("native-calls");

  addBuildModules(packages, native.modules);
  const primaryAnchorFile = eligible[0]?.manifestFile || rootBuild?.path || dominantFile || sourceFiles[0]
    || dockerfiles[0] || composeFiles[0] || evidence.files.iac[0] || actionFiles[0] || preCommitHookFiles[0]
    || nginxFiles[0] || byType.caddy?.[0] || byType.traefik?.[0] || byType.envoy?.[0] || manifestFiles[0];
  if (!packages.size && primaryAnchorFile) {
    packages.set(".", { dir: ".", name, files: [primaryAnchorFile], inferred: true });
  }
  const svcList = [...packages.values()].sort(byOwnership);

  const nodes = [];
  const edges = [];
  const findings = [];
  // Store each rule definition once in the snapshot. A future release can
  // explain this scan without consulting its own (possibly changed) rules.
  const rules = {};
  const addFinding = (rule, repo, category, nodeIds, title, evidence, impact, fix, subject) => {
    if (evidence?.kind === "absent") {
      const file = evidence.file && evidence.file !== "." ? evidence.file : primaryAnchorFile;
      if (!file) return;
      evidence = { ...evidence, file };
    } else if (evidence?.kind !== "present" || !evidence.file || evidence.file === "."
      || !Number.isInteger(evidence.line) || evidence.line < 1) return;

    const { id, version, severity: sev, threshold, limitation } = rule;
    rules[id] ??= { version, threshold, limitation, severityRule: `Every match of ${id} v${version} is assigned ${sev}.` };
    const file = evidence.kind === "present" ? `${evidence.file}:${evidence.line}` : evidence.file;
    findings.push({
      id: `S${findings.length + 1}`, sev, repo, category, nodeIds, title, file, evidence, impact, fix,
      rule: { id, version },
      ...(subject ? { subject } : {}),
      ...(evidence.kind === "present" ? excerpts.get(file) : undefined),
    });
  };

  const hasProxy = Boolean(proxyKind);
  const datastores = [];
  if (dataFiles.Pg) datastores.push({ key: "Pg", files: dataFiles.Pg, id: "db-pg", label: "PostgreSQL", sub: "Relational DB", tech: "PostgreSQL detected across manifests/IaC", badge: "Verify Pool/HA" });
  if (dataFiles.SqlServer) datastores.push({ key: "SqlServer", files: dataFiles.SqlServer, id: "db-mssql", label: "SQL Server", sub: "Relational DB", tech: "SQL Server / Azure SQL detected", badge: "Verify Pool/HA" });
  if (dataFiles.Mysql) datastores.push({ key: "Mysql", files: dataFiles.Mysql, id: "db-mysql", label: "MySQL / MariaDB", sub: "Relational DB", tech: "MySQL driver detected", badge: "Verify Pool/HA" });
  if (dataFiles.Dynamo) datastores.push({ key: "Dynamo", files: dataFiles.Dynamo, id: "db-dynamo", label: "DynamoDB", sub: "NoSQL Serverless", tech: "AWS DynamoDB detected", badge: "Verify RCU/WCU" });
  if (dataFiles.Mongo) datastores.push({ key: "Mongo", files: dataFiles.Mongo, id: "db-mongo", label: "MongoDB", sub: "Document Store", tech: "MongoDB driver detected", badge: "Verify ReplicaSet" });
  if (dataFiles.Redis) datastores.push({ key: "Redis", files: dataFiles.Redis, id: "queue-redis", label: "Redis / Valkey", sub: "Cache / Queues", tech: "Redis/Valkey detected", badge: "Check AOF" });
  if (dataFiles.Sqs) datastores.push({ key: "Sqs", files: dataFiles.Sqs, id: "queue-sqs", label: "Amazon SQS", sub: "Managed Queue", tech: "SQS detected", badge: "Check DLQ" });
  if (dataFiles.Kafka) datastores.push({ key: "Kafka", files: dataFiles.Kafka, id: "queue-kafka", label: "Apache Kafka", sub: "Event Streaming", tech: "Kafka client/cluster detected", badge: "Check Partitions" });
  if (dataFiles.ServiceBus) datastores.push({ key: "ServiceBus", files: dataFiles.ServiceBus, id: "queue-sb", label: "Azure Service Bus", sub: "Enterprise Queue", tech: "Azure Service Bus detected", badge: "Check DLQ" });
  if (dataFiles.Rabbit) datastores.push({ key: "Rabbit", files: dataFiles.Rabbit, id: "queue-rmq", label: "RabbitMQ", sub: "AMQP Broker", tech: "RabbitMQ detected", badge: "Check Quorum" });

  const hasCiNode = ciFiles.length > 0;
  // A build graph alone does not imply an external caller.
  const inferCaller = repoKind === "service" || repoKind === "cli" || repoKind === "mcp-server" ||
    (repoKind === "library" && !native.modules.length);
  const showClient = hasProxy || (svcList.length > 0 && inferCaller);
  const rowPitch = 122;
  const appColX = hasProxy ? 564 : showClient || hasCiNode ? 390 : 44;
  const outgoing = new Map();
  for (const edge of native.edges) outgoing.set(edge.fromDir, (outgoing.get(edge.fromDir) || 0) + 1);
  let nextY = 76;
  const rows = svcList.map((svc) => {
    const y = nextY;
    nextY += Math.max(rowPitch, (outgoing.get(svc.dir) || 0) * 30 + 24);
    return y;
  });
  const vbH = Math.max(540, nextY + 44, 120 + datastores.length * rowPitch);
  const dataColX = Math.max(940, appColX + (native.edges.length ? 590 : 380));
  const vbW = datastores.length ? dataColX + 260 : appColX + (native.edges.length ? 530 : 250);
  // Zone 1: Edge / Clients (+ optional CI/CD node when workflows exist)
  const clientY = hasCiNode ? 76 : Math.round(vbH / 2 - 44);
  const clientLabel = repoKind === "cli" ? "CLI / User" : repoKind === "mcp-server" ? "MCP Client" : repoKind === "library" ? "Consumers" : "Clients / Edge";
  const clientSub = repoKind === "cli" ? "Local Shell / Hook" : repoKind === "mcp-server" ? "Stdio / Local IPC" : repoKind === "library" ? "Package Imports" : "Service calls";
  const clientNode = {
    id: "client", x: 24, y: clientY, w: 152, h: 88,
    label: clientLabel, sub: clientSub, status: "ok", repo: "cross",
    role: "External callers, CLI users, MCP hosts, or API consumers",
    tech: repoKind === "service" ? "Service invocation boundary" : `${repoKind} invocation boundary`,
    scaling: "External caller entrypoint",
    files: [primaryAnchorFile],
    notes: `Inferred caller for repository kind "${repoKind}".`,
  };
  if (showClient) nodes.push(clientNode);

  let ciNode = null;
  if (hasCiNode) {
    ciNode = {
      id: "ci-cd", x: 24, y: showClient ? 76 + rowPitch : 76, w: 152, h: 88,
      ...contact(ciFiles),
      label: "CI / CD", sub: trunc(`${ciFiles.length} workflow(s)`, 24),
      status: "ok", repo: "cross",
      badge: dockerfiles.length ? `${dockerfiles.length} Dockerfile` : "CI",
      role: "Automated build, test, and deployment workflows",
      tech: "CI workflows",
      scaling: "Ephemeral CI runners",
      files: [...ciFiles, ...dockerfiles],
      notes: "Auto-detected CI/CD pipeline workflows.",
    };
    nodes.push(ciNode);
  }

  // Optional Zone 2a: Proxy / Gateway
  let proxyNode = null;
  if (hasProxy) {
    const hasSseSafe = Boolean(signals.bufferingOff);
    const hasCsp = Boolean(signals.csp);
    const proxyEvidence = [...nginxFiles, ...(byType.traefik || []), ...(byType.caddy || []), ...(byType.envoy || []),
      ...[signals.istio, signals.traefik, signals.caddy, signals.nginxImage].filter(Boolean).map((s) => s.file)];
    proxyNode = {
      id: "proxy", x: 274, y: Math.round(vbH / 2 - 46), w: 168, h: 92,
      ...contact(proxyEvidence),
      label: trunc(`${proxyKind} Proxy`, 22), sub: trunc(proxyKind, 26),
      status: (usesNginx && (!hasSseSafe || !hasCsp)) ? "warn" : "ok",
      repo: "edge",
      badge: usesNginx && !hasCsp ? "No CSP" : trunc(proxyKind, 18),
      role: "Ingress routing, TLS termination, and reverse proxy",
      tech: `${proxyKind} configuration detected`,
      scaling: "Stateless ingress / proxy layer",
      files: proxyEvidence,
      notes: `Detected ${proxyKind}. Verify CSP/HSTS headers, timeouts, and streaming buffering.`,
    };
    nodes.push(proxyNode);
    const incoming = { inferred: true, reason: "A detected proxy suggests an external client. HTTPS is assumed." };
    edges.push(buildOrthogonalEdge(clientNode, proxyNode, "HTTPS", ["browser"], incoming));
    if (usesNginx && !hasCsp && nginxFiles.length > 0) {
      if (signals.nginxServer) {
        addFinding(CHECKS.headers, "edge", "Security Headers", ["proxy"], "Missing Content-Security-Policy in Nginx", { kind: "present", ...signals.nginxServer }, "No browser-level XSS/data-exfiltration containment.", "Define strict CSP header in Nginx security-headers snippet.");
      }
    }
    if (usesNginx && !hasSseSafe && nginxFiles.length > 0) {
      if (signals.proxyPass) {
        addFinding(CHECKS.buffering, "edge", "Streaming / Proxy", ["proxy"], "Nginx proxy_buffering not disabled for streaming", { kind: "present", ...signals.proxyPass }, "Default buffering stalls SSE/streaming responses and drops idle streams at 60s.", "Add proxy_buffering off and extended proxy_read_timeout on streaming locations.");
      }
    }
  }

  const appNodes = [];
  const nodesByDir = new Map();
  const usedIds = new Set();
  svcList.forEach((svc, idx) => {
    const baseId = `pkg-${slugify(svc.native ? svc.dir === "." ? name : svc.dir : svc.name)}`;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
    usedIds.add(id);
    const node = {
      id, x: appColX, y: rows[idx], w: 196, h: 92,
      ...contact(svc.manifest || svc.files[0], svc.owner),
      label: trunc(svc.name, 22),
      sub: trunc(svc.native ? `${svc.sourceCount} native source${svc.sourceCount === 1 ? "" : "s"}` : `${stackHint} · ${svc.dir}`, 26),
      status: "ok",
      repo: slugify(svc.name),
      badge: svc.native ? "Build module" : svc.inferred ? "Inferred" : trunc(iacTools[0] || repoKind, 18),
      manifest: svc.manifest,
      location: svc.dir,
      ...(svc.native ? { buildFiles: svc.buildFiles, declarations: svc.declarations, sourceCount: svc.sourceCount } : {}),
      ...(svc.inferred ? { inferred: true } : {}),
      role: svc.native ? `Native module in ${svc.dir}` : `${repoKind} package (${svc.dir})`,
      tech: stackHint,
      scaling: "Not assessed",
      files: svc.files,
      notes: svc.native ? `${svc.dir} · Native sources ${svc.sourceCount} · Build files ${svc.buildFiles.length}` : kindSignal,
    };
    nodes.push(node);
    appNodes.push(node);
    nodesByDir.set(svc.dir, node);
    if (showClient && (!svc.buildOnly || idx === 0)) {
      const label = repoKind === "cli" ? "CLI / Hook" : repoKind === "mcp-server" ? "JSON-RPC" : repoKind === "library" ? "Import" : hasHttpServer ? "HTTP" : "Invoke";
      const reason = proxyNode
        ? "A detected proxy is paired with the package by convention. Its routing is unverified."
        : `A caller is assumed for repository kind "${repoKind}". No client binding was observed.`;
      edges.push(buildOrthogonalEdge(proxyNode || clientNode, node, label, ["browser"], { inferred: true, reason }, idx, svcList.length));
    }
  });
  const primaryApp = appNodes[0];
  // Keep the literal target and citation even for a local object file whose
  // source and build rule live in the same module.
  const routed = new Map();
  for (const { fromDir, toDir, kind, target, file, source, variable, object, definitions } of native.edges) {
    const from = nodesByDir.get(fromDir);
    const to = nodesByDir.get(toDir);
    const lane = routed.get(fromDir) || 0;
    routed.set(fromDir, lane + 1);
    const x = from.x + from.w;
    const y = from.y + 18 + lane * 30;
    const bend = x + 214 + (lane % 8) * 8;
    const end = to.y + (from === to ? 84 : 46);
    const colon = file.lastIndexOf(":");
    const evidence = declaration(file.slice(0, colon), Number(file.slice(colon + 1)), "build", excerpts);
    edges.push({
      from: from.id, to: to.id, label: trunc(`${variable || kind} ${target}`, 26), flows: ["build"],
      kind, target, file, source, variable, object, definitions,
      evidence,
      pts: [[x, Math.min(y, from.y + 80)], [x + 8, Math.min(y, from.y + 80)], [x + 8, y], [bend, y], [bend, end], [x, end]],
      lx: x + 110, ly: y,
    });
  }

  if (ciNode && primaryApp) {
    const pipeline = { inferred: true, reason: "A CI workflow is present. Its target is assumed to be the primary package." };
    if (!proxyNode && appNodes.length === 1) {
      edges.push(buildOrthogonalEdge(ciNode, primaryApp, "Build / Test", ["outbound"], pipeline));
    } else {
      // Enter from the left so the CI link never crosses other packages.
      const yBottom = vbH - 34;
      const xCi = ciNode.x + Math.round(ciNode.w / 2);
      const xApp = primaryApp.x - 24;
      const yApp = primaryApp.y + primaryApp.h - 16;
      edges.push({
        from: ciNode.id,
        to: primaryApp.id,
        label: "Build / Test",
        flows: ["outbound"],
        ...pipeline,
        dashed: true,
        pts: [[xCi, ciNode.y + ciNode.h], [xCi, yBottom], [xApp, yBottom], [xApp, yApp], [primaryApp.x, yApp]],
        lx: Math.round((xCi + xApp) / 2),
        ly: yBottom - 12,
      });
    }
  }

  // Zone 3: Datastores & Queues
  datastores.forEach((ds, idx) => {
    const y = 76 + idx * rowPitch;
    const dsNode = {
      id: ds.id,
      x: dataColX,
      y,
      w: 210,
      h: 92,
      label: trunc(ds.label, 22),
      sub: trunc(ds.sub, 26),
      status: "warn",
      repo: primaryApp?.repo || "cross",
      badge: trunc(ds.badge, 18),
      role: `${ds.sub} persistence / messaging layer`,
      tech: ds.tech,
      scaling: "Verify high availability, failover SLA, backups/PITR, and retention policies.",
      files: ds.files,
      notes: `Auto-detected ${ds.label}. Audit sizing, encryption at rest, and backup restoration.`,
    };
    nodes.push(dsNode);
    const isQueue = ds.id.startsWith("queue-");
    if (primaryApp) {
      const evidence = dataDeclarations.get(primaryApp.manifest + ":" + ds.key);
      const provenance = evidence ? { evidence } : {
        inferred: true,
        reason: `${ds.label} appears in ${ds.files[0]}. Its use by the primary package is assumed.`,
      };
      const edge = buildOrthogonalEdge(primaryApp, dsNode, isQueue ? "Async Queue" : "Data Access",
        [isQueue ? "outbound" : "browser"], provenance, idx, datastores.length);
      edge.lx = dataColX - 80;
      edges.push(edge);
    }
  });

  for (const { rule, title, impact, fix, evidence: hit } of nativeFindings) {
    const owner = nodesByDir.get(dirname(hit.file));
    addFinding(rule, owner?.repo || "cross", "Native code", owner ? [owner.id] : [], title, hit, impact, fix);
  }

  // Kind-gated, evidence-backed findings (Issues #3 & #4)
  const primaryNodeIds = primaryApp ? [primaryApp.id] : [];
  const searchedGlobs = ["*.json", "*.toml", "*.yml", "*.yaml", "*.tf", ...sourceGlobs];

  if (runServiceRules && primaryAnchorFile && !usesIac) {
    addFinding(
      CHECKS.iac,
      "cross",
      "IaC / CD",
      primaryNodeIds,
      "Verify where the deployment is defined",
      {
        kind: "absent",
        file: primaryAnchorFile,
        scope: { globs: ["*.tf", "cdk.json", "*.bicep", "Pulumi.yaml", "Chart.yaml", "kustomization.yaml", "template.yaml"], fileCount: searched, pattern: "Terraform / CDK / Bicep / Pulumi / Helm / K8s" },
        detail: `Searched ${searched} product files for IaC manifests; 0 matches.`,
      },
      "The scanned files do not establish how deployments are reproduced.",
      "Locate the release definition, including any platform repository, and check that it deploys the selected component.",
    );
  }
  const unresolvedImages = imageCoverage.artifacts.filter(image => image.status !== "configured");
  if (unresolvedImages.length) {
    const opaque = imageCoverage.unresolved.find(step => step.reason === "Indirect build command" && step.line);
    const anchor = opaque || signals.ciJobs || signals.dockerFrom;
    if (anchor) {
      const artifacts = unresolvedImages.map(image => image.file);
      if (ciNode) ciNode.status = "warn";
      addFinding(CHECKS.docker, "cross", "CI/CD", [ciNode?.id, primaryApp?.id].filter(Boolean),
        "Dockerfile exists with unresolved CI build coverage",
        { kind: "present", file: anchor.file, line: anchor.line,
          detail: "Context only. Check the build for " + artifacts.join(", ") + ". " +
            (opaque ? opaque.reason + " in " + opaque.job + " on " + opaque.events.join("/") + ". Verify which images it produces." :
              !ciFiles.length ? "The owning pipeline is unknown." : imageCoverage.unresolved.length ?
                "Some actions or commands could not be resolved." : "No matching build step detected in the owning workflow.") },
        "A build for a different artifact cannot establish coverage for this image.",
        "Check the matching workflow, trigger, build context and image smoke test.", { artifacts });
    }
  }
  evidence.controlScopes = runServiceRules
    ? scopeControls(entries, ownerBySource, packages, nodesByDir, primaryAnchorFile, primaryApp, manifestServerHit?.file)
    : [];
  for (const scope of evidence.controlScopes) {
    const { subject } = scope;
    const node = nodesByDir.get(subject.component) || primaryApp;
    const language = sourceLanguage(subject.entry) || dominant;
    const reason = requestLimitSkip(language);
    if (reason) scope.rateLimit.skipReason = reason;
    for (const key of ["otel", "rateLimit"]) {
      if (key === "rateLimit" && reason) continue;
      const control = scope[key];
      if (!searched || control.status === "attached") continue;
      const trace = key === "otel";
      const review = trace ? "Verify tracing at the service entry point" : "Verify request limits on the serving path";
      const state = control.signal ? control.signal.status + " at " + control.signal.file + ":" + control.signal.line : "no recognized local signal";
      const unresolved = trace ? [] : scope.routes.filter(r => r.status !== "attached");
      const count = scope.sourceCount + (packages.get(subject.component)?.manifest ? 1 : 0) || 1;
      if (node) node.status = "warn";
      addFinding(CHECKS[key], node?.repo || "cross", trace ? "Observability" : "Security", node ? [node.id] : [],
        review,
        {
          kind: "absent", file: subject.entry,
          scope: { globs: searchedGlobs, fileCount: count, pattern: controlPattern(key), entry: subject.entry, component: subject.component, basis: "Product sources owned by this component and its primary manifest" },
          detail: state + ". Coverage " + control.status + " for " + subject.entry + "." +
            (control.signal?.guard ? " Activation depends on the condition at " + control.signal.guard.file + ":" + control.signal.guard.line + "." : "") +
            (unresolved.length ? " Unresolved routes: " + unresolved.map(r => r.method.toUpperCase() + " " + (r.path || "(dynamic)")).join(", ") : ""),
        },
        trace ? "The scan cannot establish active tracing on this path." : "The scan cannot establish active limits for these requests.",
        trace ? "Check startup configuration and confirm a known request emits the expected trace." :
          "Verify middleware or a mapped gateway policy and check the expected limit on this route.", subject);
    }
  }

  if (runServiceRules) {
    const skipped = evidence.controlScopes.filter(s => s.rateLimit.skipReason);
    if (skipped.length < evidence.controlScopes.length) appliedRules.applied.push("rate-limiting");
    if (skipped.length) appliedRules.skipped.push({
      rule: "rate-limiting", reason: [...new Set(skipped.map(s => s.rateLimit.skipReason))].join(" "),
      entries: skipped.map(s => s.subject.entry),
    });
  }

  const zones = [];
  if (showClient || hasCiNode) zones.push({ x: 12, y: 18, w: 176, h: vbH - 36, label: showClient ? "CALLERS" : "CI" });
  if (hasProxy) zones.push({ x: 256, y: 18, w: 204, h: vbH - 36, label: "INGRESS" });
  if (svcList.length || !zones.length) {
    zones.push({ x: appColX - 24, y: 18, w: native.edges.length ? 526 : 244, h: vbH - 36, label: native.modules.length ? "BUILD MODULES" : "PACKAGES" });
  }
  if (datastores.length) zones.push({ x: dataColX - 24, y: 18, w: 262, h: vbH - 36, label: "DATA & MESSAGING" });

  const views = {};
  const flowSteps = {};
  const serverOwner = httpServerMatch && ownerBySource.get(httpServerMatch.file);
  const serverNode = serverOwner && nodesByDir.get(serverOwner.dir);
  let missingLayers = [];
  if (serverNode && (repoKind === "service" || repoKind === "mcp-server")) {
    const paths = sourceFiles.filter((path) => ownerBySource.get(path) === serverOwner);
    const internals = serviceInternals(serverNode, serverOwner, paths, httpServerMatch, proxyNode || clientNode, contact);
    views[internals.view.id] = internals.view;
    flowSteps.browser = internals.flow;
    missingLayers = internals.missing;
  }
  for (const f of findings) f.assessment = assessObservation(f, {}, rules[f.rule?.id]?.limitation);
  const notAssessed = [
    "Capacity, operating costs and provider comparisons require workload measurements and prices.",
    "Service accounts, access policies, compliance and hosting plans require an explicit audit.",
  ];
  const summary = [
    coverageText,
    `- **Stack** ${stackHint}${profile.scriptCount ? " (scripts only)" : ""}`,
    ...(profile.summary ? [`- **Source files** ${profile.summary}`] : []),
    ...(native.unresolved.length ? [`- **Unresolved build references** ${native.unresolved.length} (see evidence.unresolvedBuildReferences)`] : []),
    `- **Deployment manifests** ${evidence.files.deployManifest.join(", ") || "Not detected"}`,
    `- **Infrastructure as code** ${iacTools.join(", ") || "Not detected"}`,
    `- **CI workflows** ${ciFiles.length} · **Dockerfiles** ${dockerfiles.length} · **Compose files** ${composeFiles.length}`,
    ...imageCoverage.artifacts.map(a => "- Image `" + a.file + "` · Build " + a.status + " · PR " + a.pullRequest +
      " · Smoke " + a.smoke + " · Run " + a.success + a.builds.map(b => " · " + b.events.join("/") + " at `" + b.file + ":" + b.line + "`").join("")),
    ...imageCoverage.unresolved.slice(0, 12).map(u => "- Build unresolved · " + u.reason + " at `" + u.file + (u.line ? ":" + u.line : "") + "`"),
    "- **Datastores and messaging** " + ([...datastores.map(d => d.label),
      ...new Set(embeddedStores.map(s => "embedded " + s.engine))].join(", ") || "Not detected"),
    ...embeddedStores.map(s => "- Embedded " + s.engine + " · " + s.kind + " at `" + s.file + ":" + s.line + "`"),
    ...(embeddedStores.length ? ["- Confirm which engine is active, where its data lives and how to restore it."] : []),
    ...goListeners.map(s => "- " + s.protocol + " listener · " + s.role + " at `" + s.file + ":" + s.line + "`"),
    ...requestBounds.map(b => "- Related limit · " + b.kind + " at `" + b.file + ":" + b.line + "`. Request rate remains unverified."),
    ...goLimiters.map(l => "- Limiter " + l.status + " at `" + l.file + ":" + l.line + "`. Check which workload it controls."),
    `- **Server signals** ${evidence.files.httpServer.join(", ") || "Not detected"}`,
    `- Repository inventory · ${describeControls(controls)}`,
    ...appliedRules.skipped.filter(s => s.entries).map(s => "- Skipped " + s.rule + " · " + s.reason + " Affected entries · " + s.entries.join(", ")),
    ...evidence.controlScopes.map(s => `- Entry \`${s.subject.entry}\` · Request limits ${s.rateLimit.status} · Tracing ${s.otel.status}`),
    ...(missingLayers.length ? [`- **Not detected** ${missingLayers.join(", ")}`] : []),
  ];
  if (svcList.length) {
    const sample = svcList.slice(0, 20).map(svc => `\`${svc.name}\` (${svc.manifest || svc.dir})`).join(", ");
    const note = svcList.length > 20 ? ` (20 of ${svcList.length} shown, see project.repos for the inventory)` : "";
    summary.push(`- **Packages and modules**${note} ${sample}`);
  }

  return {
    schemaVersion: "2.3.0",
    specVersion: "2.3",
    locale: "en",
    scanMeta: identifyScan(scanMetadata(revision, repoKind, overrideKind, coverage, appliedRules, rules, includeExcerpts), inventory, findings, evidence, coverage),
    project: {
      id: slugify(name), name, org, kind: repoKind, kindSignal, appliedRules,
      coverage, ...profile.fields,
      issuePrefix: slugify(name).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) || "INFRA",
      primaryAdr: "Infra ADR",
      tagline: `Auto-scanned ${repoKind} architecture for ${name}`,
      subtitle: [coverageText, `kind: ${repoKind}`, stackHint, profile.summary].filter(Boolean).join(" · "),
      repos: [
        ...svcList.map((s) => ({ name: s.name, head: "local", stack: stackHint, manifest: s.manifest, location: s.dir })),
        ...utilities.values(),
      ],
    },
    evidence,
    defaultEnv: "detected",
    defaultNode: primaryApp?.id || nodes[0]?.id,
    flowLabels: {
      all: "All",
      ...(showClient ? { browser: hasHttpServer ? "Requests" : "Entry points" } : {}),
      ...(hasCiNode || datastores.length ? { outbound: "CI / Messaging" } : {}),
      ...(native.edges.length ? { build: "Build" } : {}),
      ...(views["current-api"] ? { sources: "Source groups" } : {}),
    },
    environments: {
      detected: {
        name: `Auto-Scanned Topology — ${name}`,
        shortName: "Auto-Scanned",
        bannerTone: coverage.skipped.length || findings.some((f) => f.sev === "critical" || f.sev === "high") ? "warning" : "ok",
        bannerText: `${coverageText}. ${nodes.length} node${nodes.length === 1 ? "" : "s"} and ${findings.length} repository observation${findings.length === 1 ? "" : "s"}.`,
        viewBox: `0 0 ${vbW} ${vbH}`,
        zones, nodes, edges,
      },
    },
    views, flowSteps, findings,
    checklist: assessmentChecklist(findings),
    decisionRationale: [{
      id: "DEC-SCAN-01", appliesTo: ["detected"],
      decision: `Detected topology for ${name} (${stackHint})`,
      why: [coverageText, kindSignal],
      tradeoffsAndCaveats: ["A static scan cannot verify live infrastructure or runtime behavior."],
    }],
    markdownSections: [
      { id: "sec-scan", title: `Scan summary (${name})`, md: summary.join("\n") },
      { id: "sec-unassessed", title: "Not assessed (no evidence)", md: notAssessed.map((s) => `- ${s}`).join("\n") },
    ],
  };
}
