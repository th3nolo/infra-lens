import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const IGNORE_DIRS = new Set([
  ".git", "node_modules", ".next", "dist", "build", ".venv", "venv",
  "__pycache__", "coverage", ".turbo", "target", "vendor", ".terraform",
  "bin", "obj", ".idea", ".vscode", ".gradle",
]);
const TOOLING_DIRS = new Set([
  "tools", "scripts", "docs", "infra-lens", ".agents", "examples", "fixtures", "test", "tests", "__tests__",
]);

function walk(dir, maxDepth = 8, depth = 0, out = []) {
  if (depth > maxDepth || !existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    if (depth === 0 && TOOLING_DIRS.has(entry.toLowerCase())) continue;
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, maxDepth, depth + 1, out);
    else out.push(full);
  }
  return out;
}

function safeRead(file) {
  try {
    const st = statSync(file);
    if (st.size > 512 * 1024) return ""; // skip huge binaries/lockfiles
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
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
function buildOrthogonalEdge(fromNode, toNode, label, flows, laneIdx = 0, totalLanes = 1) {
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
  return { from: fromNode.id, to: toNode.id, label: trunc(label, 22), flows, pts, lx, ly };
}

/**
 * Polyglot, cloud-agnostic repository auto-scanner.
 * Inspects Node/TS, Python, Go, .NET, Java/Kotlin, Rust, IaC (Terraform, CDK, SAM/CFN, Pulumi, Bicep),
 * Kubernetes/Helm/Kustomize, Docker/Compose, Edge proxies (Nginx/Traefik/Caddy/Envoy/Istio),
 * Datastores (PG, MySQL, SQL Server, DynamoDB, Mongo), and Messaging (Redis/Valkey, SQS, Kafka, Service Bus, RabbitMQ).
 * Emits a valid schemaVersion 2.1.0 starter spec (with drillable L3 views) that passes `validate-spec.mjs --strict`.
 */
export function scanRepository(repoPath, projectName, orgName) {
  const root = resolve(repoPath);
  const name = projectName || basename(root);
  const org = orgName || "Organization";
  const files = walk(root, 8);
  const rel = (f) => relative(root, f).replace(/\\/g, "/") || ".";
  const hasFile = (re) => files.filter((f) => re.test(rel(f)));

  // Container / Orchestration / IaC / CI files
  const dockerfiles = hasFile(/(^|\/)Dockerfile(\..+)?$/i);
  const composeFiles = hasFile(/(^|\/)(docker-)?compose(\..+)?\.ya?ml$/i);
  const nginxFiles = hasFile(/nginx.*\.(conf|template)$/i);
  const traefikFiles = hasFile(/traefik.*\.(ya?ml|toml)$/i);
  const caddyFiles = hasFile(/(^|\/)Caddyfile$/i);
  const envoyFiles = hasFile(/envoy.*\.(ya?ml|json)$/i);
  const tfFiles = hasFile(/\.tf$/i);
  const cdkFiles = hasFile(/(^|\/)cdk\.json$/i);
  const bicepFiles = hasFile(/\.bicep$/i);
  const pulumiFiles = hasFile(/(^|\/)Pulumi\.ya?ml$/i);
  const helmFiles = hasFile(/(^|\/)Chart\.ya?ml$/i);
  const kustomizeFiles = hasFile(/(^|\/)kustomization\.ya?ml$/i);
  const samCfnFiles = hasFile(/(^|\/)(template|sam|serverless|cloudformation|.*stack.*)\.(ya?ml|json)$/i);
  const ciFiles = hasFile(/(\.github\/workflows\/.+\.ya?ml|\.gitlab-ci\.ya?ml|azure-pipelines\.ya?ml|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/i);

  // Polyglot application manifests
  const pkgFiles = hasFile(/(^|\/)package\.json$/i);
  const pyFiles = hasFile(/(^|\/)(pyproject\.toml|requirements.*\.txt|Pipfile)$/i);
  const goFiles = hasFile(/(^|\/)go\.mod$/i);
  const dotnetFiles = hasFile(/\.(csproj|fsproj|sln)$/i);
  const javaFiles = hasFile(/(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/i);
  const rustFiles = hasFile(/(^|\/)Cargo\.toml$/i);
  const yamlFiles = hasFile(/\.ya?ml$/i).slice(0, 60);

  const combinedText = (list) => list.map(safeRead).join("\n");
  const pkgText = combinedText(pkgFiles);
  const pyText = combinedText(pyFiles);
  const goText = combinedText(goFiles);
  const dotnetText = combinedText(dotnetFiles);
  const javaText = combinedText(javaFiles);
  const rustText = combinedText(rustFiles);
  const allManifestText = [pkgText, pyText, goText, dotnetText, javaText, rustText].join("\n");

  const composeText = combinedText(composeFiles);
  const nginxText = combinedText(nginxFiles);
  const proxyText = [nginxText, combinedText(traefikFiles), combinedText(caddyFiles), combinedText(envoyFiles)].join("\n");
  const ciText = combinedText(ciFiles);
  const dockerText = combinedText(dockerfiles);
  const iacText = [
    combinedText(tfFiles),
    combinedText(cdkFiles),
    combinedText(bicepFiles),
    combinedText(pulumiFiles),
    combinedText(samCfnFiles),
    combinedText(helmFiles),
    combinedText(kustomizeFiles),
  ].join("\n");
  const k8sYamlText = yamlFiles.map(safeRead).filter((t) => /kind:\s*(Deployment|StatefulSet|Ingress|Service|VirtualService|HorizontalPodAutoscaler)/i.test(t)).join("\n");
  const allInfraText = [allManifestText, composeText, proxyText, iacText, k8sYamlText].join("\n");

  // Detect languages / stacks
  const stacks = [];
  if (pkgFiles.length) stacks.push("Node/TS");
  if (pyFiles.length) stacks.push(/fastapi/i.test(pyText) ? "Python/FastAPI" : /django/i.test(pyText) ? "Python/Django" : "Python");
  if (goFiles.length) stacks.push("Go");
  if (dotnetFiles.length) stacks.push(".NET");
  if (javaFiles.length) stacks.push(/spring/i.test(javaText) ? "Java/Spring" : "Java/JVM");
  if (rustFiles.length) stacks.push("Rust");
  const stackHint = stacks.slice(0, 3).join(" + ") || "Container App";

  // Detect IaC & Orchestration archetype
  const iacTools = [];
  if (tfFiles.length) iacTools.push("Terraform");
  if (cdkFiles.length) iacTools.push("AWS CDK");
  if (samCfnFiles.length && /AWSTemplateFormatVersion|AWS::Serverless|provider:\s*\n\s*name:\s*aws/i.test(iacText)) iacTools.push("SAM/CloudFormation");
  if (bicepFiles.length) iacTools.push("Azure Bicep");
  if (pulumiFiles.length) iacTools.push("Pulumi");
  if (helmFiles.length || kustomizeFiles.length || k8sYamlText.length > 0) iacTools.push("Kubernetes/Helm");
  const usesIac = iacTools.length > 0;
  const isK8s = helmFiles.length > 0 || kustomizeFiles.length > 0 || k8sYamlText.length > 0;
  const isServerless = /AWS::Serverless::Function|aws_lambda_function|@aws-cdk\/aws-lambda|aws_lambda\.Function|new\s+(?:lambda\.)?Function\(|mangum|azure-functions|@azure\/functions|functions-framework/i.test(allInfraText);
  const usesIstioEnvoy = envoyFiles.length > 0 || /istio|VirtualService|envoy/i.test(k8sYamlText + iacText);

  // Detect Proxies
  const usesNginx = nginxFiles.length > 0 || /nginx/i.test(dockerText);
  const usesTraefik = traefikFiles.length > 0 || /traefik/i.test(composeText + k8sYamlText);
  const usesCaddy = caddyFiles.length > 0 || /caddy/i.test(composeText);
  const proxyKind = usesNginx ? "Nginx" : usesIstioEnvoy ? "Envoy / Istio" : usesTraefik ? "Traefik" : usesCaddy ? "Caddy" : null;

  // Detect Datastores across ALL languages
  const usesPg = /"pg"|postgres|drizzle-orm\/(node-postgres|postgres-js)|provider\s*=\s*["']postgresql["']|psycopg|asyncpg|pgx|npgsql|org\.postgresql/i.test(allInfraText);
  const usesMysql = /mysql2|pymysql|go-sql-driver\/mysql|MySqlConnector|mysql-connector|provider\s*=\s*["']mysql["']/i.test(allInfraText);
  const usesSqlServer = /mssql|Microsoft\.Data\.SqlClient|pyodbc|azuresql|sqlserver|Microsoft\.Sql\/servers/i.test(allInfraText);
  const usesDynamo = /dynamodb|AWS::DynamoDB|aws_dynamodb_table/i.test(allInfraText);
  const usesMongo = /mongoose|pymongo|mongodb|mongo-driver/i.test(allInfraText);

  // Detect Messaging / Queues / Cache across ALL languages
  const usesRedis = /ioredis|bullmq|valkey|\bredis\b|StackExchange\.Redis/i.test(allInfraText);
  const usesSqs = /client-sqs|AWS::SQS|aws_sqs_queue|\bsqs\b/i.test(allInfraText);
  const usesKafka = /kafkajs|confluent-kafka|sarama|spring-kafka|Confluent\.Kafka|rdkafka|strimzi/i.test(allInfraText);
  const usesServiceBus = /@azure\/service-bus|Azure\.Messaging\.ServiceBus|azure-servicebus|Microsoft\.ServiceBus/i.test(allInfraText);
  const usesRabbit = /amqplib|pika|rabbitmq|MassTransit\.RabbitMQ/i.test(allInfraText);

  // Detect Observability, KMS/Secrets, Rate Limiting across ALL languages
  const usesKms = /@google-cloud\/kms|@aws-sdk\/client-kms|boto3.*kms|\bkms\b|keyvault|Azure\.Security\.KeyVault|hashicorp\/vault|aws_kms_key/i.test(allInfraText);
  const usesOtel = /@opentelemetry\/|opentelemetry-|go\.opentelemetry\.io\/otel|OpenTelemetry|io\.opentelemetry|datadog|dd-trace|sentry/i.test(allInfraText);
  const usesRateLimit = /rate-limit|ratelimit|slowapi|throttl|cloud.?armor|aws_wafv2|limit_req|local_ratelimit|AspNetCoreRateLimit|Bucket4j|governor/i.test(allInfraText);

  // Discover distinct services (monorepo / microservices / multi-Dockerfile), excluding tooling/docs folders
  const serviceDirs = new Map();
  const manifestFiles = [...pkgFiles, ...pyFiles, ...goFiles, ...dotnetFiles, ...javaFiles, ...rustFiles, ...dockerfiles];
  for (const f of manifestFiles) {
    const r = rel(f);
    const dir = dirname(r);
    if (dir === "." || dir === "") continue;
    const topParts = dir.split("/");
    if (TOOLING_DIRS.has(topParts[0].toLowerCase()) || topParts[0].toLowerCase() === "deploy") continue;
    const svcKey = (["services", "apps", "packages", "cmd", "microservices"].includes(topParts[0]) && topParts[1])
      ? `${topParts[0]}/${topParts[1]}`
      : topParts[0];
    if (!serviceDirs.has(svcKey)) {
      serviceDirs.set(svcKey, { dir: svcKey, name: basename(svcKey), files: [] });
    }
    serviceDirs.get(svcKey).files.push(r);
  }
  const discoveredServices = [...serviceDirs.values()].slice(0, 6);

  // Discover L3 internal source layers across common polyglot source folders
  const sourceFiles = files.map(rel);
  const matchFiles = (re) => sourceFiles.filter((r) => re.test(r)).slice(0, 3);
  const mwFiles = matchFiles(/(^|\/)(middleware|middlewares|auth|guards|interceptors|security)(\/|$)/i);
  const routeFiles = matchFiles(/(^|\/)(routes|router|controllers|handlers|endpoints|api|cmd)(\/|$)/i);
  const serviceFiles = matchFiles(/(^|\/)(services|domain|usecases|internal|src|app)(\/|$)/i);
  const workerFiles = matchFiles(/(^|\/)(workers|jobs|queues|consumers|cron|tasks)(\/|$)/i);
  const dataFiles = matchFiles(/(^|\/)(db|database|repositories|repos|models|prisma|drizzle|migrations|schemas|dao|store)(\/|$)/i);
  const hasWorkerLayer = workerFiles.length > 0;

  // Build collision-free topology with explicit orthogonal pts/lx/ly
  const nodes = [];
  const edges = [];
  const findings = [];
  let fid = 1;
  const addFinding = (sev, repo, category, nodeIds, title, file, impact, fix) => {
    findings.push({ id: `S${fid++}`, sev, repo, category, nodeIds, title, file, impact, fix });
  };

  const hasProxy = Boolean(proxyKind);
  const datastores = [];
  if (usesPg) datastores.push({ id: "db-pg", label: "PostgreSQL", sub: "Relational DB", tech: "PostgreSQL detected across manifests/IaC", badge: "Verify Pool/HA" });
  if (usesSqlServer) datastores.push({ id: "db-mssql", label: "SQL Server", sub: "Relational DB", tech: "SQL Server / Azure SQL detected", badge: "Verify Pool/HA" });
  if (usesMysql) datastores.push({ id: "db-mysql", label: "MySQL / MariaDB", sub: "Relational DB", tech: "MySQL driver detected", badge: "Verify Pool/HA" });
  if (usesDynamo) datastores.push({ id: "db-dynamo", label: "DynamoDB", sub: "NoSQL Serverless", tech: "AWS DynamoDB detected", badge: "Verify RCU/WCU" });
  if (usesMongo) datastores.push({ id: "db-mongo", label: "MongoDB", sub: "Document Store", tech: "MongoDB driver detected", badge: "Verify ReplicaSet" });
  if (usesRedis) datastores.push({ id: "queue-redis", label: "Redis / Valkey", sub: "Cache / Queues", tech: "Redis/Valkey detected", badge: "Check AOF" });
  if (usesSqs) datastores.push({ id: "queue-sqs", label: "Amazon SQS", sub: "Managed Queue", tech: "SQS detected", badge: "Check DLQ" });
  if (usesKafka) datastores.push({ id: "queue-kafka", label: "Apache Kafka", sub: "Event Streaming", tech: "Kafka client/cluster detected", badge: "Check Partitions" });
  if (usesServiceBus) datastores.push({ id: "queue-sb", label: "Azure Service Bus", sub: "Enterprise Queue", tech: "Azure Service Bus detected", badge: "Check DLQ" });
  if (usesRabbit) datastores.push({ id: "queue-rmq", label: "RabbitMQ", sub: "AMQP Broker", tech: "RabbitMQ detected", badge: "Check Quorum" });

  // Compute viewBox height dynamically to prevent vertical overflow
  const svcList = discoveredServices.length > 1
    ? discoveredServices.slice(0, 4)
    : [{ dir: ".", name: isServerless ? "Serverless API" : "Application API", files: manifestFiles.slice(0, 3).map(rel) }];
  const maxRows = Math.max(svcList.length, datastores.length, 2);
  const rowPitch = 122;
  const vbH = Math.max(540, 120 + maxRows * rowPitch);
  const vbW = 1200;

  // Zone 1: Edge / Clients
  const clientNode = {
    id: "client", x: 24, y: Math.round(vbH / 2 - 44), w: 152, h: 88,
    label: "Clients / Edge", sub: "HTTPS Traffic", status: "ok", repo: "cross",
    role: "External browsers, mobile apps, webhooks, or API consumers",
    tech: "TLS termination at edge / API Gateway / Load Balancer",
    scaling: "External traffic entrypoint",
    files: ciFiles.length ? ciFiles.slice(0, 2).map(rel) : [rel(manifestFiles[0] || root)],
    notes: "Auto-detected external entrypoint.",
  };
  nodes.push(clientNode);

  // Optional Zone 2a: Proxy / Gateway
  let proxyNode = null;
  if (hasProxy) {
    const hasSseSafe = /proxy_buffering\s+off/i.test(nginxText);
    const hasCsp = /Content-Security-Policy/i.test(proxyText);
    const k8sIngressFiles = yamlFiles.filter((f) => /kind:\s*(Ingress|VirtualService|Gateway)/i.test(safeRead(f)));
    const proxyEvidence = [...nginxFiles, ...traefikFiles, ...caddyFiles, ...envoyFiles, ...k8sIngressFiles, ...composeFiles].slice(0, 3).map(rel);
    proxyNode = {
      id: "proxy", x: 274, y: Math.round(vbH / 2 - 46), w: 168, h: 92,
      label: trunc(`${proxyKind} Proxy`, 22), sub: trunc(proxyKind, 26),
      status: (usesNginx && (!hasSseSafe || !hasCsp)) ? "warn" : "ok",
      repo: "edge",
      badge: usesNginx && !hasCsp ? "No CSP" : trunc(proxyKind, 18),
      role: "Ingress routing, TLS termination, and reverse proxy",
      tech: `${proxyKind} configuration detected`,
      scaling: "Stateless ingress / proxy layer",
      files: proxyEvidence.length ? proxyEvidence : [rel(manifestFiles[0] || root)],
      notes: `Detected ${proxyKind}. Verify CSP/HSTS headers, timeouts, and streaming buffering.`,
    };
    nodes.push(proxyNode);
    edges.push(buildOrthogonalEdge(clientNode, proxyNode, "HTTPS", ["browser"]));
    if (usesNginx && !hasCsp) {
      addFinding("high", "edge", "Security Headers", ["proxy"], "Missing Content-Security-Policy in Nginx", rel(nginxFiles[0] || root), "No browser-level XSS/data-exfiltration containment.", "Define strict CSP header in Nginx security-headers snippet.");
    }
    if (usesNginx && !hasSseSafe && /proxy_pass/i.test(nginxText)) {
      addFinding("medium", "edge", "Streaming / Proxy", ["proxy"], "Nginx proxy_buffering not disabled for streaming", rel(nginxFiles[0] || root), "Default buffering stalls SSE/streaming responses and drops idle streams at 60s.", "Add proxy_buffering off and extended proxy_read_timeout on streaming locations.");
    }
  }

  // Zone 2b: Application / Compute Service Nodes
  const appColX = hasProxy ? 564 : 390;
  const appNodes = [];
  svcList.forEach((svc, idx) => {
    const nodeId = svcList.length === 1 ? "app" : `svc-${slugify(svc.name)}`;
    const y = 76 + idx * rowPitch;
    const node = {
      id: nodeId,
      x: appColX,
      y,
      w: 196,
      h: 92,
      label: trunc(svcList.length === 1 ? svc.name : svc.name, 22),
      sub: trunc(isServerless ? `${stackHint} · FaaS` : isK8s ? `${stackHint} · K8s` : stackHint, 26),
      status: (!usesRateLimit || !usesOtel) ? "warn" : "ok",
      repo: svcList.length === 1 ? "backend" : slugify(svc.name),
      badge: iacTools.length ? trunc(iacTools[0], 18) : (dockerfiles.length ? `${dockerfiles.length} Dockerfile` : "No IaC"),
      role: `Application workload (${svc.dir})`,
      tech: `${stackHint} (${iacTools.join(", ") || "no IaC detected"})`,
      scaling: isServerless
        ? "Serverless concurrency scaling; audit cold starts, timeout caps, and downstream throttling."
        : isK8s
          ? "Kubernetes HPA horizontal scaling; audit PodDisruptionBudget, requests/limits, and maxSurge."
          : "Verify statelessness, connection pool caps, and graceful SIGTERM shutdown.",
      files: svc.files.length ? svc.files.slice(0, 3) : [rel(root)],
      notes: `Auto-scanned: IaC=[${iacTools.join(",") || "none"}], OTel=${usesOtel}, RateLimit=${usesRateLimit}, KMS=${usesKms}.`,
    };
    nodes.push(node);
    appNodes.push(node);
    edges.push(buildOrthogonalEdge(proxyNode || clientNode, node, isServerless ? "Invoke/HTTP" : "HTTP/REST", ["browser"], idx, svcList.length));
  });

  // Zone 3: Datastores & Queues
  const dataColX = 940;
  const primaryApp = appNodes[0];
  primaryApp.childViewId = "current-api";
  datastores.slice(0, 4).forEach((ds, idx) => {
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
      repo: primaryApp.repo,
      badge: trunc(ds.badge, 18),
      role: `${ds.sub} persistence / messaging layer`,
      tech: ds.tech,
      scaling: "Verify high availability, failover SLA, backups/PITR, and retention policies.",
      files: (composeFiles.length ? composeFiles : iacTools.length ? [...tfFiles, ...cdkFiles, ...bicepFiles, ...samCfnFiles, ...helmFiles] : manifestFiles).slice(0, 2).map(rel),
      notes: `Auto-detected ${ds.label}. Audit sizing, encryption at rest, and backup restoration.`,
    };
    nodes.push(dsNode);
    const isQueue = ds.id.startsWith("queue-");
    edges.push(buildOrthogonalEdge(primaryApp, dsNode, isQueue ? "Async Queue" : "Data Access", [isQueue ? "outbound" : "browser"], idx, Math.min(datastores.length, 4)));
  });

  const primaryNodeIds = [primaryApp.id];
  if (!usesIac) {
    addFinding("high", "cross", "IaC / CD", primaryNodeIds, "No Infrastructure-as-Code manifests detected", rel(root), "Infrastructure is not version-controlled or reproducible via PR review.", "Add Terraform, Pulumi, AWS CDK, Bicep, or Helm charts with CI/CD.");
  }
  if (dockerfiles.length > 0 && ciFiles.length > 0 && !/docker\s+build|build-push-action|kaniko|buildah/i.test(ciText)) {
    addFinding("medium", "cross", "CI/CD", primaryNodeIds, "Dockerfile exists but CI does not build container image", rel(ciFiles[0]), "Container regressions merge undetected until deploy time.", "Add a CI stage that builds and smoke-tests the container image.");
  }
  if (!usesOtel) {
    addFinding("medium", primaryApp.repo, "Observability", primaryNodeIds, "No OpenTelemetry or APM instrumentation detected", rel(manifestFiles[0] || root), "Limited distributed tracing and latency/error visibility in production.", "Add OpenTelemetry SDK + structured JSON access logging.");
  }
  if (!usesRateLimit) {
    addFinding("high", "cross", "Security", primaryNodeIds, "No application or edge rate limiting detected", rel(root), "Public APIs and webhooks are exposed to burst/abuse traffic.", "Configure edge WAF/rate limiting (API Gateway throttling, Cloud Armor, AWS WAF, or Cloudflare) with 429 Retry-After.");
  }
  if (findings.length === 0) {
    addFinding("low", "cross", "Audit Baseline", primaryNodeIds, "Starter auto-scan complete — verify runtime configs manually", rel(manifestFiles[0] || root), "Static manifest scan cannot confirm runtime IAM roles, backups, or load ceilings.", "Complete deep audit using infra-audit-blueprint skill across all 6 pillars.");
  }

  // Choose polymorphic capacityModel + costModel by detected archetype
  const capacityModel = isServerless
    ? {
        kind: "serverless-concurrency",
        title: "Serverless Concurrency Simulator",
        subtitle: "Peak concurrent executions vs account/reserved concurrency ceiling",
        unit: "concurrent executions",
        adminReserve: 50,
        tiers: [
          { id: "default-acct", label: "Default Account Quota (1000)", maxCapacity: 1000, computeUsd: 0, sla: "Managed Regional SLA", slaTier: "regional", ha: true },
          { id: "reserved-200", label: "Reserved Pool (200)", maxCapacity: 200, computeUsd: 40, sla: "Managed Regional SLA", slaTier: "regional", ha: true },
        ],
        current: { tier: "reserved-200", rps: 120, avgDurationMs: 180, burstFactor: 3, queueWorkers: 20 },
        recommended: { tier: "default-acct", rps: 120, avgDurationMs: 180, burstFactor: 3, queueWorkers: 20 },
      }
    : isK8s
      ? {
          kind: "k8s-replicas",
          title: "Kubernetes Cluster Capacity Simulator",
          subtitle: "Rolling update surge vCPU demand vs node pool ceiling",
          unit: "vCPU cores",
          adminReserve: 2,
          tiers: [
            { id: "k8s-small", label: "3× 4-vCPU Nodes (12 vCPU)", maxCapacity: 12, computeUsd: 260, sla: "Multi-AZ SLA", slaTier: "regional", ha: true },
            { id: "k8s-medium", label: "6× 4-vCPU Nodes (24 vCPU)", maxCapacity: 24, computeUsd: 520, sla: "Multi-AZ SLA", slaTier: "regional", ha: true },
          ],
          current: { tier: "k8s-small", serviceCount: Math.max(serviceDirs.size, svcList.length, 4), replicasPerService: 2, cpuPerPod: 0.5, surgePct: 25 },
          recommended: { tier: "k8s-medium", serviceCount: Math.max(serviceDirs.size, svcList.length, 4), replicasPerService: 2, cpuPerPod: 0.5, surgePct: 25 },
        }
      : {
          kind: "connection-pool",
          title: "Database Connection Pool Simulator",
          subtitle: "Peak connections during simultaneous rolling deploy",
          unit: "connections",
          rollingMultiplier: 2,
          adminReserve: 5,
          tiers: [
            { id: "small", label: "Small DB (max 50)", maxCapacity: 50, computeUsd: 25, sla: "No SLA", slaTier: "none", ha: false },
            { id: "standard", label: "Standard DB (max 100)", maxCapacity: 100, computeUsd: 60, sla: "Zonal SLA", slaTier: "zonal", ha: false },
            { id: "ha", label: "Multi-AZ HA DB (max 200)", maxCapacity: 200, computeUsd: 160, sla: "Regional HA", slaTier: "regional", ha: true },
          ],
          current: { tier: "small", maxInstances: 2, workerInstances: 1, apiPool: 10, workerPool: 5, jobPool: 4, listenConnectionsPerApi: 0 },
          recommended: { tier: "standard", maxInstances: 2, workerInstances: 1, apiPool: 5, workerPool: 5, jobPool: 2, listenConnectionsPerApi: 0 },
        };

  const costModel = isServerless
    ? {
        mode: "formula",
        cloudName: "Serverless Cloud",
        subtitle: "Usage-metered estimate (invocations, NoSQL/DB storage, queue, observability)",
        unitMetric: { dimensionId: "millionsReq", label: "1M reqs" },
        dimensions: [
          { id: "millionsReq", label: "Monthly Requests (millions)", type: "slider", min: 1, max: 100, step: 1, default: 5, unit: "M req/mo" },
          { id: "storageGb", label: "Datastore Storage (GB)", type: "slider", min: 5, max: 500, step: 5, default: 25, unit: "GB" },
          { id: "waf", label: "Edge WAF / Rate Limit", type: "toggle", default: true },
        ],
        lineItems: [
          { id: "faas", label: "Serverless Functions ({millionsReq}M req/mo)", color: "var(--chart-2)", terms: [{ dimension: "millionsReq", ratePerUnitUsd: 3.5 }] },
          { id: "db", label: "Managed NoSQL / DB ({storageGb} GB)", color: "var(--chart-1)", baseUsd: 10, terms: [{ dimension: "storageGb", ratePerUnitUsd: 0.25 }] },
          { id: "queue", label: "Managed Queue / Event Bus", color: "var(--chart-4)", baseUsd: 5, terms: [{ dimension: "millionsReq", ratePerUnitUsd: 0.4 }] },
          { id: "waf", label: "Edge WAF + API Gateway", color: "var(--chart-5)", baseUsd: 15, when: { dimension: "waf", truthy: true } },
        ],
        scenarios: [
          { id: "starter", label: "Starter (5M req/mo)", tier: "reserved-200", millionsReq: 5, storageGb: 25, waf: false },
          { id: "growth", label: "Growth (30M req/mo)", tier: "default-acct", millionsReq: 30, storageGb: 100, waf: true },
        ],
      }
    : isK8s
      ? {
          mode: "formula",
          cloudName: "Managed Kubernetes",
          subtitle: "Control plane + worker nodes + load balancers + managed state",
          unitMetric: { dimensionId: "services", label: "service" },
          dimensions: [
            { id: "services", label: "Microservices Count", type: "slider", min: 2, max: 40, step: 1, default: Math.max(serviceDirs.size, svcList.length, 4), unit: "svcs" },
            { id: "nodes", label: "Worker Nodes (4 vCPU)", type: "slider", min: 2, max: 20, step: 1, default: 3, unit: "nodes" },
            { id: "waf", label: "Ingress WAF + NAT Gateway", type: "toggle", default: true },
          ],
          lineItems: [
            { id: "cp", label: "Kubernetes Control Plane", color: "var(--chart-1)", baseUsd: 73 },
            { id: "nodes", label: "Worker Node Pool ({nodes} nodes)", color: "var(--chart-2)", terms: [{ dimension: "nodes", ratePerUnitUsd: 95 }] },
            { id: "edge", label: "Ingress Load Balancer + NAT + WAF", color: "var(--chart-5)", baseUsd: 65, when: { dimension: "waf", truthy: true } },
            { id: "obs", label: "Cluster Observability ({services} services)", color: "var(--chart-3)", baseUsd: 25, terms: [{ dimension: "services", ratePerUnitUsd: 4 }] },
          ],
          scenarios: [
            { id: "pilot", label: "Pilot Cluster (3 nodes)", tier: "k8s-small", services: Math.max(serviceDirs.size, svcList.length, 4), nodes: 3, waf: true },
            { id: "prod", label: "Production HA (6 nodes)", tier: "k8s-medium", services: Math.max(serviceDirs.size, svcList.length, 8), nodes: 6, waf: true },
          ],
        }
      : {
          cloudName: "Managed Cloud",
          subtitle: "Baseline estimate (customize pricing tiers for your target cloud)",
          activeBillingThresholdHours: 0,
          apiIdleMonthlyUsd: 15,
          apiActiveSlopeUsd: 35,
          apiInstanceBillingMonthlyUsd: 45,
          workerHalfCpuMonthlyUsd: 12,
          workerOneCpuMonthlyUsd: 25,
          queueMonthlyUsd: usesRedis ? 20 : 0,
          queueHaMonthlyUsd: usesRedis ? 75 : 0,
          edgeMonthlyUsd: 18,
          wafMonthlyUsd: 12,
          frontendCdnMonthlyUsd: 3,
          frontendContainerMonthlyUsd: 15,
          securityMonthlyUsd: 2,
          obsBaseMonthlyUsd: 5,
          obsPerUnitMonthlyUsd: 0.2,
          stagingZeroMonthlyUsd: 10,
          stagingEnvMonthlyUsd: 35,
          labels: {
            dbName: datastores[0]?.label || "Primary Database",
            apiName: "Application API",
            workerName: "Background Workers",
            edgeName: "Edge Load Balancer",
            wafLabel: "Managed WAF",
            unitMetricLabel: "tenant",
          },
          scenarios: [
            { id: "mvp", label: "MVP Starter", tier: "small", apiInstances: 1, workerInstances: 1, storageGb: 15, unitCount: 5, wafEnabled: false, observabilityEnabled: true },
            { id: "prod", label: "Production SLA", tier: "standard", apiInstances: 2, workerInstances: 1, storageGb: 40, unitCount: 25, wafEnabled: true, observabilityEnabled: true },
          ],
        };

  const zones = hasProxy
    ? [
        { x: 12, y: 18, w: 176, h: vbH - 36, label: "CLIENTS / EDGE" },
        { x: 256, y: 18, w: 528, h: vbH - 36, label: "INGRESS & COMPUTE" },
        { x: 916, y: 18, w: 262, h: vbH - 36, label: "DATA & MESSAGING" },
      ]
    : [
        { x: 16, y: 18, w: 204, h: vbH - 36, label: "CLIENTS / EDGE" },
        { x: 356, y: 18, w: 268, h: vbH - 36, label: "APPLICATION COMPUTE" },
        { x: 916, y: 18, w: 262, h: vbH - 36, label: "DATA & MESSAGING" },
      ];

  // Build collision-free, zero-crossing C4 Level 3 internal view (`views["current-api"]`)
  const fallbackEv = primaryApp.files.length ? primaryApp.files : [rel(root)];
  const primaryDb = datastores.find((d) => d.id.startsWith("db-"));
  const primaryQueue = datastores.find((d) => d.id.startsWith("queue-"));
  const rowTopY = hasWorkerLayer ? 68 : 96;
  const rowMidY = 230;
  const rowBotY = hasWorkerLayer ? 392 : 332;
  const nodeH = hasWorkerLayer ? 84 : 88;
  const midY = (y) => Math.round(y + nodeH / 2);

  const l3Nodes = [
    {
      id: "ext-edge",
      external: true,
      x: 28,
      y: rowTopY,
      w: 168,
      h: nodeH,
      label: trunc(proxyNode ? proxyNode.label : "Clients / Edge", 22),
      sub: trunc(proxyNode ? proxyNode.sub : "HTTPS Ingress", 26),
      status: proxyNode ? proxyNode.status : "ok",
      repo: proxyNode ? proxyNode.repo : "cross",
      badge: "External",
      role: "External ingress boundary feeding this service",
      tech: proxyNode ? proxyNode.tech : "TLS / HTTP ingress",
      files: proxyNode ? proxyNode.files : fallbackEv,
      notes: "External context boundary node representing upstream caller.",
    },
    {
      id: "auth-mw",
      x: 288,
      y: rowTopY,
      w: 204,
      h: nodeH,
      label: "Auth & Middleware",
      sub: trunc(mwFiles.length ? `${mwFiles.length} middleware file(s)` : "Request Pipeline", 26),
      status: usesRateLimit ? "ok" : "warn",
      repo: primaryApp.repo,
      badge: usesRateLimit ? "Rate Limited" : "Verify Limits",
      role: "Authentication, validation, CORS, and rate-limit middleware",
      tech: stackHint,
      files: mwFiles.length ? mwFiles : fallbackEv,
      notes: mwFiles.length
        ? `Auto-detected middleware/auth modules: ${mwFiles.join(", ")}.`
        : "Verify auth verification, request validation, and rate limiting in ingress middleware.",
    },
    {
      id: "api-router",
      x: 288,
      y: rowBotY,
      w: 204,
      h: nodeH,
      label: "Routes & Controllers",
      sub: trunc(routeFiles.length ? `${routeFiles.length} route/cmd file(s)` : "HTTP Handlers", 26),
      status: "ok",
      repo: primaryApp.repo,
      badge: trunc(isServerless ? "Handlers" : "REST / RPC", 18),
      role: "Endpoint routing, request parsing, and response serialization",
      tech: stackHint,
      files: routeFiles.length ? routeFiles : fallbackEv,
      notes: routeFiles.length
        ? `Auto-detected routing/handler modules: ${routeFiles.join(", ")}.`
        : "Auto-inferred API entrypoint router.",
    },
    {
      id: "domain-services",
      x: 628,
      y: rowTopY,
      w: 212,
      h: nodeH,
      label: "Domain Services",
      sub: trunc(serviceFiles.length ? `${serviceFiles.length} service/src file(s)` : "Business Logic", 26),
      status: usesOtel ? "ok" : "warn",
      repo: primaryApp.repo,
      badge: usesOtel ? "OTel Traced" : "Add OTel",
      role: "Core domain logic, orchestration, and downstream calls",
      tech: stackHint,
      files: serviceFiles.length ? serviceFiles : fallbackEv,
      notes: serviceFiles.length
        ? `Auto-detected service modules: ${serviceFiles.join(", ")}.`
        : "Core business logic layer.",
    },
    ...(hasWorkerLayer
      ? [
          {
            id: "bg-workers",
            x: 628,
            y: rowMidY,
            w: 212,
            h: nodeH,
            label: "Workers & Jobs",
            sub: trunc(`${workerFiles.length} worker/job file(s)`, 26),
            status: "warn",
            repo: primaryApp.repo,
            badge: "Async Jobs",
            role: "Background job consumers, scheduled tasks, and async relays",
            tech: stackHint,
            files: workerFiles,
            notes: `Auto-detected worker/job modules: ${workerFiles.join(", ")}. Verify graceful SIGTERM drain.`,
          },
        ]
      : []),
    {
      id: "data-repo",
      x: 628,
      y: rowBotY,
      w: 212,
      h: nodeH,
      label: "Data & Repositories",
      sub: trunc(dataFiles.length ? `${dataFiles.length} db/model file(s)` : "Persistence Layer", 26),
      status: primaryDb ? "warn" : "ok",
      repo: primaryApp.repo,
      badge: primaryDb ? "Verify Pool Cap" : "Data Layer",
      role: "Database clients, repositories, models, and transaction boundaries",
      tech: primaryDb ? `${stackHint} · ${primaryDb.label}` : stackHint,
      files: dataFiles.length ? dataFiles : fallbackEv,
      notes: dataFiles.length
        ? `Auto-detected data/repository modules: ${dataFiles.join(", ")}.`
        : "Audit connection pooling, query timeouts, and migrations.",
    },
    {
      id: "ext-obs",
      external: true,
      x: 960,
      y: rowTopY,
      w: 204,
      h: nodeH,
      label: trunc(usesKms ? "KMS & Telemetry" : "Observability", 22),
      sub: trunc(usesOtel ? "OTel / APM" : "Logs & Metrics", 26),
      status: usesOtel ? "ok" : "warn",
      repo: "cross",
      badge: "External",
      role: "External telemetry, tracing, and key management boundary",
      tech: usesOtel ? "OpenTelemetry / APM" : "Structured logging",
      files: fallbackEv,
      notes: "External observability / security dependency.",
    },
    ...(hasWorkerLayer
      ? [
          {
            id: "ext-queue",
            external: true,
            x: 960,
            y: rowMidY,
            w: 204,
            h: nodeH,
            label: trunc(primaryQueue ? primaryQueue.label : "Async Broker", 22),
            sub: trunc(primaryQueue ? primaryQueue.sub : "Queue / Events", 26),
            status: "warn",
            repo: primaryApp.repo,
            badge: "External",
            role: "External message queue / event broker boundary",
            tech: primaryQueue ? primaryQueue.tech : "Async queue broker",
            files: fallbackEv,
            notes: "External messaging boundary.",
          },
        ]
      : []),
    {
      id: "ext-db",
      external: true,
      x: 960,
      y: rowBotY,
      w: 204,
      h: nodeH,
      label: trunc(primaryDb ? primaryDb.label : primaryQueue ? primaryQueue.label : "External Store", 22),
      sub: trunc(primaryDb ? primaryDb.sub : primaryQueue ? primaryQueue.sub : "Downstream Data", 26),
      status: primaryDb || primaryQueue ? "warn" : "ok",
      repo: primaryApp.repo,
      badge: "External",
      role: "External persistence boundary outside service process",
      tech: primaryDb ? primaryDb.tech : primaryQueue ? primaryQueue.tech : "Downstream API / Store",
      files: fallbackEv,
      notes: "External datastore boundary.",
    },
  ];

  const l3Edges = [
    {
      from: "ext-edge",
      to: "auth-mw",
      label: "HTTP In",
      flows: ["browser"],
      pts: [[196, midY(rowTopY)], [288, midY(rowTopY)]],
      lx: 242,
      ly: rowTopY - 14,
    },
    {
      from: "auth-mw",
      to: "api-router",
      label: "Authorized",
      flows: ["browser"],
      pts: [[390, rowTopY + nodeH], [390, rowBotY]],
      lx: 390,
      ly: Math.round((rowTopY + nodeH + rowBotY) / 2),
    },
    {
      from: "api-router",
      to: "domain-services",
      label: "Dispatch",
      flows: ["browser"],
      pts: [[492, midY(rowBotY)], [560, midY(rowBotY)], [560, midY(rowTopY)], [628, midY(rowTopY)]],
      lx: 560,
      ly: Math.round((midY(rowTopY) + midY(rowBotY)) / 2),
    },
    ...(hasWorkerLayer
      ? [
          {
            from: "domain-services",
            to: "bg-workers",
            label: "Enqueue",
            flows: ["outbound"],
            pts: [[734, rowTopY + nodeH], [734, rowMidY]],
            lx: 734,
            ly: Math.round((rowTopY + nodeH + rowMidY) / 2),
          },
          {
            from: "bg-workers",
            to: "data-repo",
            label: "Persist",
            flows: ["outbound"],
            pts: [[734, rowMidY + nodeH], [734, rowBotY]],
            lx: 734,
            ly: Math.round((rowMidY + nodeH + rowBotY) / 2),
          },
          {
            from: "bg-workers",
            to: "ext-queue",
            label: "Broker",
            flows: ["outbound"],
            pts: [[840, midY(rowMidY)], [960, midY(rowMidY)]],
            lx: 900,
            ly: midY(rowMidY) - 18,
          },
        ]
      : [
          {
            from: "domain-services",
            to: "data-repo",
            label: "Query / TX",
            flows: ["browser"],
            pts: [[734, rowTopY + nodeH], [734, rowBotY]],
            lx: 734,
            ly: Math.round((rowTopY + nodeH + rowBotY) / 2),
          },
        ]),
    {
      from: "domain-services",
      to: "ext-obs",
      label: "Traces",
      flows: ["browser"],
      dashed: true,
      pts: [[840, midY(rowTopY)], [960, midY(rowTopY)]],
      lx: 900,
      ly: midY(rowTopY) - 18,
    },
    {
      from: "data-repo",
      to: "ext-db",
      label: "Data I/O",
      flows: ["browser"],
      pts: [[840, midY(rowBotY)], [960, midY(rowBotY)]],
      lx: 900,
      ly: midY(rowBotY) - 18,
    },
  ];

  const views = {
    "current-api": {
      id: "current-api",
      parentEnv: "detected",
      parentNodeId: primaryApp.id,
      title: `${primaryApp.label} Internals`,
      subtitle: `Auto-scanned C4 Level 3 component layout (${stackHint})`,
      level: "L3",
      bannerTone: !usesRateLimit || !usesOtel ? "warning" : "ok",
      bannerText: `Inferred internal service architecture from source directories (${l3Nodes.filter((n) => !n.external).length} internal components, ${l3Nodes.filter((n) => n.external).length} external boundaries).`,
      viewBox: "0 0 1200 540",
      zones: [
        { x: 16, y: 18, w: 196, h: 504, label: "EXTERNAL INGRESS" },
        { x: 244, y: 18, w: 628, h: 504, label: "SERVICE INTERNALS (C4 L3)" },
        { x: 904, y: 18, w: 280, h: 504, label: "EXTERNAL DEPENDENCIES" },
      ],
      nodes: l3Nodes,
      edges: l3Edges,
    },
  };

  const flowSteps = {
    browser: {
      title: "Request Lifecycle (L2 -> L3)",
      description: `Auto-generated request flow entering ${primaryApp.label} and traversing inferred internal layers.`,
      steps: [
        {
          step: 1,
          viewId: "detected",
          from: proxyNode ? proxyNode.id : clientNode.id,
          to: primaryApp.id,
          label: "Ingress Request",
          note: `External traffic enters ${primaryApp.label}.`,
        },
        {
          step: 2,
          viewId: "current-api",
          from: "ext-edge",
          to: "auth-mw",
          label: "Middleware Pipeline",
          note: "Request passes authentication, validation, and rate limiting.",
        },
        {
          step: 3,
          viewId: "current-api",
          from: "api-router",
          to: "domain-services",
          label: "Service Dispatch",
          note: "Controller routes validated input to domain service layer.",
        },
        {
          step: 4,
          viewId: "current-api",
          from: "data-repo",
          to: "ext-db",
          label: "Persistence Call",
          note: "Repository layer reads/writes external datastore.",
        },
      ],
    },
  };

  return {
    schemaVersion: "2.1.0",
    specVersion: "2.1",
    locale: "en",
    project: {
      id: slugify(name),
      name,
      org,
      issuePrefix: slugify(name).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) || "INFRA",
      primaryAdr: "Infra ADR",
      tagline: `Auto-scanned infrastructure blueprint for ${name}`,
      subtitle: `${files.length} files scanned · ${stackHint} · IaC: ${iacTools.join(", ") || "none"} · ${ciFiles.length} CI workflows`,
      costSummary: "See Cost Sim",
      repos: discoveredServices.length > 1
        ? discoveredServices.map((s) => ({ name: s.name, head: "local", stack: stackHint }))
        : [{ name, head: "local", stack: stackHint }],
    },
    defaultEnv: "detected",
    defaultNode: primaryApp.id,
    capacityModel,
    costModel,
    flowLabels: {
      all: "All",
      browser: "Request Flow",
      outbound: "Async / Messaging",
    },
    flowDescriptions: {
      all: "All auto-detected components and connections.",
      browser: "Client to application request flow.",
      outbound: "Async queue / event streaming processing flow.",
    },
    environments: {
      detected: {
        name: `Auto-Scanned Topology — ${name}`,
        shortName: "Auto-Scanned",
        bannerTone: findings.some((f) => f.sev === "critical" || f.sev === "high") ? "warning" : "ok",
        bannerText: `Generated automatically by infra-lens scan (${files.length} files, ${nodes.length} nodes, ${findings.length} heuristic findings). Enrich with target production environments, ADRs, and compliance details.`,
        viewBox: `0 0 ${vbW} ${vbH}`,
        zones,
        nodes,
        edges,
      },
    },
    views,
    flowSteps,
    findings,
    checklist: findings.map((f) => ({
      id: f.id,
      label: f.fix,
      tag: f.sev === "critical" ? "Critical" : f.sev === "high" ? "High" : f.sev === "medium" ? "Medium" : "Low",
      priority: f.sev,
      done: false,
    })),
    scaling: {
      statelessMatrix: [
        {
          component: primaryApp.label,
          classification: "Stateless (Verify in code)",
          statefulness: "stateless",
          stateHeld: "Verify no local disk/in-memory session state",
          horizontalReady: "Yes (verify autoscaling limits)",
          blocker: "Audit local memory caches, rate limits, and downstream DB/queue bottlenecks.",
        },
        ...(datastores.slice(0, 2).map((ds) => ({
          component: ds.label,
          classification: "Stateful (Source of truth)",
          statefulness: "stateful",
          stateHeld: ds.sub,
          horizontalReady: ds.id === "db-dynamo" || ds.id === "queue-sqs" || ds.id === "queue-kafka" ? "Partitioned / Managed" : "Vertical + Read Replicas",
          blocker: "Verify failover HA, backup PITR, and throughput/connection limits.",
        }))),
      ],
      stages: [
        { stage: "E0", name: "Baseline / MVP", target: "Initial launch", changes: "Close critical/high scan findings, add IaC and health checks." },
        { stage: "E1", name: "Horizontal Compute", target: "Multi-instance HA", changes: "Run ≥2 replicas with zero-downtime rolling deploys and rate limiting." },
        { stage: "E2", name: "Resilient State & Async", target: "High throughput", changes: "Enable Multi-AZ HA datastores, DLQs, and autoscaling workers." },
      ],
      capacityTests: [
        { id: "CT-1", name: "Edge Burst & Rate Limit Test", tool: "k6 / Artillery", goal: "Verify 429 protection and latency under burst traffic.", threshold: "p99 < 250ms, 0 unhandled 5xx, rate limiter cuts abusive bursts." },
        { id: "CT-2", name: "Rolling Deploy Under Load", tool: "CI canary + synthetic load", goal: "Confirm zero 5xx errors and capacity headroom during rollout.", threshold: "0 dropped requests; peak capacity < 80% of ceiling." },
        { id: "CT-3", name: "Downstream Outage / Failover Drill", tool: "Chaos fault injection + backup restore", goal: "Verify graceful degradation, retries/DLQ, and clean restore.", threshold: "RTO/RPO within SLA target; 0 data loss." },
      ],
    },
    multicloud: {
      scaleToZeroVerdict: {
        headline: isServerless
          ? "Serverless architecture scales to zero natively; audit cold starts and minimum provisioned concurrency."
          : "Audit which workloads can scale to zero (batch jobs, staging) vs always-on APIs/stateful stores.",
        canScaleToZero: ["Batch / migration jobs", "Preview / staging environments", "Static frontend CDN"],
        cannotScaleToZero: ["Primary stateful datastores", "Low-latency always-on consumers"],
        tip: "Compare total monthly cost including egress, NAT gateways, and operational overhead.",
      },
      providers: [
        { id: "primary", name: isServerless ? "AWS Serverless" : isK8s ? "Managed Kubernetes (EKS/GKE/AKS)" : "Primary Managed Cloud", compute: stackHint, scaleToZero: isServerless ? "Yes (FaaS)" : "Jobs + Staging", database: datastores[0]?.label || "Managed DB", queue: datastores.find((d) => d.id.startsWith("queue-"))?.label || "Managed Queue", monthlyEst: "See Cost Sim", verdict: "Baseline detected architecture." },
        { id: "alternative", name: "Alternative Cloud / Self-Hosted", compute: "Containers / Managed PaaS", scaleToZero: "Partial", database: "Managed Relational / NoSQL", queue: "Managed Broker", monthlyEst: "Compare via audit", verdict: "Evaluate lock-in, regional compliance, and team familiarity." },
      ],
    },
    iamAndNetwork: {
      ilbVerdict: {
        neededNow: isK8s && svcList.length > 2,
        summary: isK8s && svcList.length > 2
          ? "Multiple internal services detected — use internal service mesh / private ClusterIP / ILB for east-west traffic."
          : "Evaluate whether services communicate over private HTTP or exclusively through private datastores/queues.",
        reasons: ["Keep datastores and queues on private subnets with zero public IP exposure."],
        whenNeeded: ["Private synchronous service-to-service APIs or internal admin control planes."],
      },
      separationPrinciples: [
        "Separate dev, staging, and production accounts/projects and credentials.",
        "Use short-lived OIDC/Workload Identity Federation in CI/CD instead of static keys.",
      ],
      serviceAccounts: [
        {
          name: `${slugify(name)}-app-sa`,
          workload: primaryApp.label,
          roles: ["Least-privilege runtime datastore/queue access", "Structured telemetry writer"],
          secrets: ["Runtime DB/API credentials via Secrets Manager"],
          mustNotHave: "Admin/Owner IAM roles, schema DDL privileges in production, or CI deploy credentials.",
        },
        {
          name: `${slugify(name)}-deploy-ci-sa`,
          workload: "CI/CD Pipeline (OIDC)",
          roles: ["Image/artifact publisher", "Scoped deployment role"],
          secrets: ["None (ephemeral OIDC token)"],
          mustNotHave: "Read access to production PII or runtime secrets.",
        },
      ],
    },
    compliance: {
      auditScopeLabel: name,
      gdprScorecard: [
        { area: "Encryption & Access Controls", category: "encryption", status: usesKms ? "ok" : "warn", codeEvidence: `KMS detected: ${usesKms}`, gap: "Verify encryption at rest, TLS 1.2+, and KMS key rotation." },
        { area: "DSAR Export & Right to Erasure", category: "dsar", status: "warn", codeEvidence: "Requires manual application audit", gap: "Confirm whether PII is stored; if yes, implement automated export and deletion workflows." },
      ],
      reprocessingRisks: [
        "Audit event/webhook logs and DLQs to ensure deleted user PII cannot be resurrected during replay.",
      ],
      customerReadiness: [
        { segment: "Internal / Early Pilot", status: "ok", badge: "Starter", detail: "Viable after resolving High/Critical findings from static scan." },
        { segment: "Regulated / Enterprise (GDPR, SOC 2)", status: "warn", badge: "Needs Audit", detail: "Complete full manual audit across IAM, audit logs, HA SLA, and DPA." },
      ],
      contractualChecklist: [
        { item: "SLA & Subprocessor Transparency", why: "Align contractual uptime promises with actual database and compute HA tiers." },
      ],
    },
    selfHosted: isServerless || isK8s
      ? {
          notApplicable: `Detected cloud-native ${isServerless ? "serverless" : "Kubernetes"} architecture (${iacTools.join(", ")}); bare-metal/Coolify self-hosted playbook is not applicable unless migrating on-prem.`,
          ingressOptions: [],
          addOnServices: [],
          bareMetalChecklist: [],
          graduationTriggers: [],
        }
      : {
          headline: "Self-Hosted & Cloud Graduation Playbook",
          summary: "Starter guidance if hosting initial stages on a VPS/Coolify before graduating to managed cloud.",
          ingressOptions: [
            { name: "Zero-Open-Port Tunnel (Cloudflare Tunnel)", status: "ok", portsOpen: "0 inbound ports", pros: "Hides origin IP, free WAF/TLS, works behind CGNAT.", caveats: "Check streaming idle timeouts and upload size caps." },
          ],
          addOnServices: [
            { category: "Uptime & Off-Box Alerts", tool: "Uptime Kuma + external ping monitor", why: "Detect host or ISP outages immediately.", exposure: "Internal VPN/Zero-Trust only" },
          ],
          bareMetalChecklist: [
            "Bind databases and queues strictly to localhost/private Docker networks (never 0.0.0.0).",
            "Configure encrypted off-site backups (3-2-1 rule) and monthly restore drills.",
          ],
          graduationTriggers: [
            { phase: "Stage 1 — Self-Hosted / Staging", when: "Pre-SLA validation", action: "Tunnel ingress + automated off-site backups + container resource limits." },
            { phase: "Stage 2 — Managed Cloud SLA", when: "Paid SLA or compliance audit", action: "Migrate to managed database/compute with isolated IAM and IaC." },
          ],
        },
    decisionRationale: [
      {
        id: "DEC-SCAN-01",
        appliesTo: ["detected"],
        decision: `Baseline auto-detected topology for ${name} (${stackHint})`,
        why: [
          `Scanned ${files.length} files across ${manifestFiles.length} manifests/Dockerfiles and ${iacTools.length ? iacTools.join(", ") : "no IaC yet"}.`,
          "Use this starter spec as the input to a full 6-pillar audit with the infra-audit-blueprint skill.",
        ],
        tradeoffsAndCaveats: [
          "Static auto-scanning cannot inspect live cloud IAM bindings, runtime env vars, or database row volumes.",
        ],
      },
    ],
    markdownSections: [
      {
        id: "sec-scan",
        title: `1. Auto-Scan Summary (${name})`,
        md: `Scanned \`${root}\` (${files.length} files).\n\n- **Stacks:** ${stackHint}\n- **IaC / Orchestration:** ${iacTools.join(", ") || "None detected"}\n- **CI Workflows:** ${ciFiles.length}\n- **Dockerfiles / Compose:** ${dockerfiles.length} / ${composeFiles.length}\n- **Datastores & Messaging:** ${datastores.map((d) => d.label).join(", ") || "None detected"}\n- **Observability (OTel/APM):** ${usesOtel} | **KMS/Vault:** ${usesKms} | **Rate Limiting:** ${usesRateLimit}`,
      },
    ],
  };
}
