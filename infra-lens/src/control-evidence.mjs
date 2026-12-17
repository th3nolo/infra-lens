// Static declarations and calls have different meanings. Neither proves
// a live service is using the control. Keep only the matched expression,
// never the rest of the line (which can contain credentials or user data).
const CONTROLS = {
  otel: {
    name: "Observability",
    dependency: /^(?:@opentelemetry\/|opentelemetry(?:[-_.\/]|$)|go\.opentelemetry\.io\/otel\b|io\.opentelemetry\.|tracing[_-]opentelemetry\b|@sentry\/|sentry(?:[-_]sdk)?$|dd-trace$|datadog$)/i,
    use: /\b(?:new\s+(?:NodeSDK|TracerProvider)|Sentry\.init|sentry_sdk\.init|sentry::init|tracer\.(?:startSpan|start_as_current_span)|otel\.(?:Tracer|Meter|SetTracerProvider)|trace\.set_tracer_provider|opentelemetry::global::tracer|ddtrace\.patch_all|tracing_opentelemetry::layer)\s*\(/g,
  },
  kms: {
    name: "KMS",
    dependency: /^(?:@google-cloud\/kms|@aws-sdk\/client-kms|google[-.]cloud[-.]kms|aws_sdk_kms|azure[.-]keyvault(?:[.-]keys)?)$/i,
    use: /\b(?:new\s+(?:KeyManagementServiceClient|KMSClient|KeyClient)|kms\.(?:Key|NewFromConfig)|(?:kms_v1\.)?KeyManagementServiceClient)\s*\(|\bboto3\.client\s*\(\s*["']kms["']/g,
  },
  rateLimit: {
    name: "Rate limiting",
    dependency: /^(?:slowapi|express-rate-limit|tower_governor|governor|ratelimit|rate-limiter-flexible|AspNetCoreRateLimit|bucket4j)$/i,
    use: /\b(?:rateLimit\s*\(\s*\{|(?:slowapi\.Limiter|RateLimiter(?:::(?:new|direct|keyed))?|Bucket4j\.builder)\s*\(|new\s+RateLimiter\s*\{)/g,
  },
};

export const controlPattern = key => key === "rateLimit"
  ? CONTROLS[key].use.source + "|" + NGINX_LIMIT.source : CONTROLS[key].use.source;

export function createControls() {
  return Object.fromEntries(Object.keys(CONTROLS).map(key => [key, { status: "not-detected" }]));
}

const KMS_RESOURCE = /\bresource\s+"(?:aws_kms_key|google_kms_crypto_key|azurerm_key_vault_key)"/;
const NGINX_LIMIT = /\blimit_req[ \t]+zone[ \t]*=/;
// Common words such as "use" and "from" occur throughout large trees.
// Only tokenize files that mention a supported provider or call.
const CANDIDATE = /KMS|kms|KeyManagement|KeyClient|[Kk]ey[Vv]ault|NodeSDK|TracerProvider|[Ss]entry|tracer\.|trace\.|otel\.|[Oo]pen[Tt]elemetry|ddtrace|dd-trace|datadog|[Rr]ateLimit|rate-limit|ratelimit|slowapi|Bucket4j|bucket4j|governor/;
const IMPORT = /(?:^[ \t]*(?:from|import|use)\s+(?:[\w*{}, \t]+?\bfrom\s+)?|(?:\brequire|\bimport)\s*\(\s*)["']?([@\w./-]+)/gm;
const C_STYLE = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;
const HASH_STYLE = /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|#[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;

function record(controls, key, status, file, text, index, token) {
  if (controls[key].status === "configured" || controls[key].status === status) return;
  const line = text.slice(0, index).split("\n").length;
  const column = index - text.lastIndexOf("\n", index - 1);
  // A regex can span a masked comment. Never put its original contents
  // back into an exported citation, even on a line with a real call.
  let length = 0;
  while (length < Math.min(120, token.length) && !/[\r\n]/.test(token[length]) &&
         text[index + length] === token[length]) length++;
  const excerpt = token.slice(0, length).trimEnd();
  controls[key] = { status, file, line, column, excerpt };
}

// Only recognized import names and literal provider identifiers need
// to survive string masking. Other strings cannot trigger call detection.
function blank(token) {
  if (!token.includes("\n")) return " ".repeat(token.length);
  return token.replace(/[^\r\n]+/g, run => " ".repeat(run.length));
}

export function inspectControls(controls, files, { path, text, language, types, dependencies }) {
  function declare(name, at) {
    if (at < 0) return;
    for (const [key, rule] of Object.entries(CONTROLS)) {
      if (language === "Go" && key === "rateLimit") continue;
      if (rule.dependency.test(name)) record(controls, key, "declared", path, text, at, name);
    }
  }
  for (const dep of dependencies || []) declare(dep, text.indexOf(dep));
  if (types.has("nginx") || types.has("terraform")) {
    const terraform = types.has("terraform");
    const key = terraform ? "kms" : "rateLimit";
    const cleaned = text.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/g,
      s => /^"(?:aws_kms_key|google_kms_crypto_key|azurerm_key_vault_key)"$/.test(s) ? s : blank(s));
    const hit = (terraform ? KMS_RESOURCE : NGINX_LIMIT).exec(cleaned);
    if (hit) {
      files[key].push(path);
      record(controls, key, "configured", path, text, hit.index, hit[0]);
    }
    return;
  }
  if (!language || !CANDIDATE.test(text)) return;
  const trivia = ["Python", "Ruby"].includes(language) ? HASH_STYLE : C_STYLE;
  const code = text.replace(trivia, token => {
    if (/^["'][@\w./-]+["']$/.test(token)) return token;
    return blank(token);
  });
  for (const match of code.matchAll(IMPORT)) {
    const name = match[1];
    declare(name, match.index + match[0].lastIndexOf(name));
  }
  const local = /\b(?:struct|class|impl)\s+RateLimiter\b/.exec(code);
  if (local && language !== "Go") record(controls, "rateLimit", "declared", path, text, local.index, local[0]);
  for (const [key, rule] of Object.entries(CONTROLS)) {
    if (language === "Go" && key === "rateLimit") continue;
    for (const call of code.matchAll(rule.use)) {
      const prefix = code.slice(code.lastIndexOf("\n", call.index - 1) + 1, call.index);
      if (/^\s*#|\b(?:class|function|def|fn)\s*$/.test(prefix)) continue;
      files[key].push(path);
      record(controls, key, "configured", path, text, call.index, call[0]);
      break;
    }
  }
}

export function describeControls(controls) {
  return Object.entries(CONTROLS).map(([key, rule]) => {
    const hit = controls[key];
    const label = "**" + rule.name + "** ";
    if (hit.status === "not-detected") return label + (key === "rateLimit" ? "No recognized limiter signal" : "Not detected");
    const status = hit.status !== "configured" ? "Declared only" :
      key === "rateLimit" && hit.file.endsWith(".go") ? "Limiter configured, request coverage unknown" : "Detected";
    return label + status + " (`" + hit.file + ":" + hit.line + "` · `" + hit.excerpt + "`)";
  }).join(" · ");
}
