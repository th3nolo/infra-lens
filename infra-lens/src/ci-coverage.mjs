import { posix } from "node:path";

// A conservative subset of CI syntax. Follow only literal references to files
// already inventoried. There is no shell, YAML evaluation, checkout or network.
const clean = s => s.trim().replace(/^(['"])(.*)\1$/, "$2");
function relative(root, value) {
  if (!root || !value || !/^[\w./-]+$/.test(value) || value.startsWith("/")) return null;
  const path = posix.join(root, value);
  return path === ".." || path.startsWith("../") ? null : path;
}

function rows(text) {
  return text.split(/\r?\n/).map((source, i) => ({
    line: i + 1, indent: source.search(/\S/), value: source.replace(/\s+#.*$/, "").trim(),
  })).filter(r => r.value && !r.value.startsWith("#"));
}

function composeTargets(file, lines) {
  const targets = [];
  let services = false, service, indent;
  for (const [i, r] of lines.entries()) {
    if (r.indent === 0) {
      services = r.value === "services:";
      service = indent = undefined;
    } else if (services) {
      indent ??= r.indent;
      if (r.indent === indent) service = /^([\w.-]+):/.exec(r.value)?.[1];
      if (!service || !/^build:/.test(r.value)) continue;
      let context = clean(r.value.slice(6)) || ".", dockerfile = "Dockerfile";
      for (let j = i + 1; lines[j]?.indent > r.indent; j++) {
        const m = /^(context|dockerfile):\s*(.*)/.exec(lines[j].value);
        if (m?.[1] === "context") context = clean(m[2]);
        if (m?.[1] === "dockerfile") dockerfile = clean(m[2]);
      }
      targets.push({ service, context, dockerfile, file, line: r.line });
    }
  }
  return targets;
}

// Explicit CI scope plus a narrow Compose shape. A config with runtime
// options, unknown top-level keys, or any image-only service is not a builder
// candidate. Outside these paths, preserve ordinary Compose attribution.
export function ciComposeCandidate(file, text) {
  if (!/(?:^|\/)(?:\.ci|(?:utils?|tools)\/ci)\//.test(file)) return false;
  const [header, ...lines] = rows(text);
  if (header?.indent !== 0 || header.value !== "services:" || !lines.length) return false;
  const indent = lines[0].indent;
  let service, propertyIndent, build, image, block, buildIndent, argsIndent;
  for (const row of lines) {
    if (row.indent < indent || indent < 1) return false;
    if (row.indent === indent) {
      if (service && !(build && image)) return false;
      if (!/^[\w.-]+:$/.test(row.value)) return false;
      service = row.value;
      propertyIndent = undefined;
      build = image = false;
      block = false;
      buildIndent = argsIndent = undefined;
      continue;
    }
    propertyIndent ??= row.indent;
    if (row.indent < propertyIndent) return false;
    if (row.indent > propertyIndent) {
      if (!block) return false;
      buildIndent ??= row.indent;
      if (row.indent < buildIndent) return false;
      if (row.indent === buildIndent) {
        argsIndent = row.value === "args:" ? row.indent : undefined;
        if (!argsIndent && !/^(?:context|dockerfile):[ \t]+["'.\w/:-]+$/.test(row.value)) return false;
      } else if (!argsIndent || !/^[\w-]+:(?:[ \t]+.*)?$/.test(row.value)) return false;
      continue;
    }
    block = false;
    if (!image && /^image:\s+\S/.test(row.value)) image = true;
    else if (!build && /^build:(?:\s+\S.*)?$/.test(row.value)) {
      build = true;
      block = row.value === "build:";
    } else return false;
  }
  return Boolean(service && build && image);
}

function workflow(file, lines) {
  const github = /^(\.github|\.gitea)\/workflows\/[^/]+\.ya?ml$/i.exec(file);
  const provider = github ? github[1].slice(1) : /^\.gitlab-ci\.ya?ml$/i.test(file) ? "gitlab" :
    /^(?:azure-pipelines\.ya?ml|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/i.test(file) ? "other" : null;
  const events = new Set();
  const steps = [];
  let on = false, job = null, script = -1, jobs = -1, jobIndent, defaultDir = ".", jobDir, stepDir;
  let eventIndent, jobGuard, stepGuard;
  const guard = value => /^(?:false|0|\$\{\{\s*false\s*\}\})$/.test(value) ? "disabled" : "conditional";
  for (const [i, r] of lines.entries()) {
    const { value, indent, line } = r;
    if (!indent) {
      on = /^["']?on["']?:/.test(value);
      jobs = /^jobs:/.test(value) ? 0 : -1;
      jobIndent = undefined;
      if (provider === "gitlab") job = /^([\w.-]+):/.exec(value)?.[1] || null;
    }
    if (on) {
      if (indent) eventIndent ??= indent;
      const trigger = !indent ? value.slice(value.indexOf(":") + 1) :
        indent === eventIndent ? value.split(":")[0] : "";
      for (const match of trigger.matchAll(/\b(pull_request(?:_target)?|push|release|workflow_dispatch|workflow_call|schedule|merge_group)\b/g)) events.add(match[0]);
      continue;
    }
    if (jobs === 0 && indent > 0) {
      jobIndent ??= indent;
      if (indent === jobIndent) job = /^([\w.-]+):/.exec(value)?.[1] || null;
    }
    if (jobs === 0 && indent === jobIndent) jobDir = jobGuard = stepGuard = undefined;
    if (/^-\s/.test(value)) stepDir = stepGuard = undefined;
    if (/^(?:-\s+)?if:/.test(value)) {
      const condition = guard(value.slice(value.indexOf(":") + 1).trim());
      if (indent === jobIndent + 2 && !value.startsWith("-")) jobGuard = condition;
      else stepGuard = condition;
    }
    if (script >= 0 && indent <= script) script = -1;
    if (/^(?:script|before_script):\s*$/.test(value) && provider === "gitlab") { script = indent; continue; }
    const directoryField = /^(-\s+)?working-directory:\s*(.*)$/.exec(value);
    if (directoryField) {
      const directory = clean(directoryField[2]);
      if (!job) defaultDir = directory;
      else if (!directoryField[1] && lines[i - 1]?.value === "run:") jobDir = directory;
      else stepDir = directory;
    }
    const action = /^(?:-\s*)?uses:\s*(.+)/.exec(value)?.[1];
    const run = /^(?:-\s*)?run:\s*(.+)/.exec(value)?.[1] || (script >= 0 ? value.replace(/^-\s*/, "") : null);
    if (!action && !run) continue;
    const step = { file, line, job, directory: stepDir || jobDir || defaultDir, guard: jobGuard || stepGuard };
    if (stepGuard === "disabled") step.guard = stepGuard;
    const base = value.startsWith("-") ? indent : indent - 2;
    for (let j = i + 1; lines[j]?.indent > base; j++) {
      const input = /^(file|context|working-directory|if):\s*(.+)/.exec(lines[j].value);
      if (!input) continue;
      if (input[1] === "if") {
        if (step.guard !== "disabled") step.guard = guard(input[2]);
      } else step[input[1] === "file" ? "dockerfile" : input[1] === "context" ? "context" : "directory"] = clean(input[2]);
    }
    if (run && /^[|>][-+]?$/.test(run)) {
      for (let j = i + 1; lines[j]?.indent > (value.startsWith("-") ? indent + 2 : indent); j++) {
        const command = lines[j].value;
        if (/^cd\s+/.test(command)) {
          step.directory = relative(step.directory, clean(command.slice(3)));
          continue;
        }
        steps.push({ ...step, line: lines[j].line, command });
      }
      continue;
    }
    steps.push({ ...step, ...(action ? { action: clean(action) } : { command: clean(run) }) });
  }
  return { file, provider, events: events.size ? [...events] : ["unknown"], steps };
}

// Retain build instructions only during this scan. The exported spec carries
// normalized citations and targets, never raw commands, env or credential values.
export function collectCI() {
  const pipelines = new Map(), compose = new Map(), scripts = new Map();
  function inspect(path, text, types) {
    if (types.has("ci") || types.has("action")) pipelines.set(path, workflow(path, rows(text)));
    if (types.has("compose")) compose.set(path, composeTargets(path, rows(text)));
    if (/^(?:[^:]+\/)?package\.json$/.test(path) && text.includes('"scripts"')) {
      let commands;
      try { commands = JSON.parse(text)?.scripts; } catch { return; }
      if (!commands || typeof commands !== "object") return;
      for (const [name, command] of Object.entries(commands)) {
        if (typeof command !== "string" || !/\b(docker|podman|buildah|kaniko)\b/.test(command)) continue;
        const offset = text.indexOf(JSON.stringify(command));
        if (offset >= 0) scripts.set(path + "#" + name, { file: path, line: text.slice(0, offset).split("\n").length, command });
      }
    }
  }

  function assess(dockerfiles) {
    const artifacts = new Map(dockerfiles.map(file => [file, { file, builds: [], smoke: "unknown", success: "unobserved" }]));
    const unresolved = [], roots = [], excluded = [];
    for (const root of pipelines.values()) {
      if (!root.provider) { excluded.push(root.file); continue; }
      if (root.events.length === 1 && root.events[0] === "workflow_call") continue;
      roots.push(root.file);
      if (root.provider === "other") {
        unresolved.push({ workflow: root.file, file: root.file, reason: "Unsupported CI provider" });
        continue;
      }
      const visited = new Set(), tags = new Map();
      function evaluate(step, via = []) {
        const { file, line, job } = step;
        const ref = { workflow: root.file, provider: root.provider, events: root.events, job, file, line, via,
          ...(step.guard || via.some(v => v.conditional) ? { conditional: true } : {}) };
        const unknown = reason => unresolved.push({ ...ref, reason });
        if (step.guard === "disabled") return unknown("Disabled step or job");
        const base = relative(".", step.directory);
        const add = (target, context, extra = {}) => {
          if (!target || !context) return unknown("Dynamic build input");
          const artifact = artifacts.get(target);
          if (!artifact) return unknown("Target outside inventoried Dockerfiles");
          artifact.builds.push({ ...ref, context, ...extra });
          return artifact;
        };
        const hop = [...via, { file, line, job, ...(ref.conditional ? { conditional: true } : {}) }];
        if (step.action) {
          if (/^docker\/build-push-action@/.test(step.action)) {
            const context = relative(base, step.context || ".");
            add(step.dockerfile ? relative(base, step.dockerfile) : relative(context, "Dockerfile"), context);
          } else if (step.action.startsWith("./")) {
            const key = relative(".", step.action);
            const child = pipelines.get(key) || pipelines.get(key + "/action.yml") || pipelines.get(key + "/action.yaml");
            if (!child || hop.length > 12) return unknown("Unresolved local action or workflow");
            if (visited.has(child.file)) return;
            visited.add(child.file);
            for (const sub of child.steps) evaluate(sub, hop);
          } else if (step.action.includes("/.github/workflows/")) unknown("External reusable workflow");
          return;
        }
        const cmd = step.command;
        const script = /^(?:node\s+--run|(?:npm|pnpm|yarn)\s+run)\s+([\w:.-]+)/.exec(cmd);
        if (script) {
          const source = scripts.get(relative(base, "package.json") + "#" + script[1]);
          if (source && hop.length < 3) evaluate({ ...source, job, directory: step.directory }, hop);
          else if (/build|docker|image/.test(script[1])) unknown("Unresolved package script");
          return;
        }
        const multi = /^docker(?:\s+|-)compose\s+(.*?)\bbuild(?:\s+(.+))?$/.exec(cmd);
        if (multi) {
          const args = multi[1];
          const configs = [...args.matchAll(/(?:^|\s)(?:-f|--file)\s+(\S+)/g)].map(m => relative(base, clean(m[1])));
          if (!configs.length) {
            const file = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"]
              .map(name => relative(base, name)).find(f => compose.has(f));
            if (!file) return unknown("No literal Compose file");
            configs.push(file);
            const override = file.replace(/\.ya?ml$/, ext => ".override" + ext);
            if (compose.has(override)) configs.push(override);
          }
          if (configs.some(f => !compose.has(f))) return unknown("Unresolved Compose selection");
          const services = (multi[2] || "").split(/\s+/).filter(v => v && !v.startsWith("-"));
          const targets = new Map();
          for (const config of configs) for (const target of compose.get(config)) targets.set(target.service, target);
          if (!targets.size) unknown("No resolved Compose build");
          for (const t of targets.values()) {
            if (services.length && !services.includes(t.service)) continue;
            const context = relative(posix.dirname(configs[0]), t.context);
            add(relative(context, t.dockerfile), context, { compose: { file: t.file, line: t.line, service: t.service } });
          }
          return;
        }
        const smoke = /^(?:docker|podman)\s+run\s+(?:--rm\s+)?([\w./:-]+)\s+(?:--version|--help|(?:\.\/)?(?:smoke(?:-test)?|healthcheck)(?:\.sh)?)(?:\s|$)/.exec(cmd);
        if (smoke) {
          const built = tags.get(job + "#" + smoke[1]);
          if (built) {
            built.smoke = "configured";
            (built.smokeSteps ??= []).push(ref);
          }
          return;
        }
        const build = /^(?:(?:docker|podman)\s+(?:buildx\s+)?build|buildah\s+(?:bud|build)|(?:\/kaniko\/)?executor)\s+(.+)/.exec(cmd);
        if (!build) {
          // A filename such as build/runner.go can drive lint, tests or
          // version checks. Look at the script name and commands, not ancestors.
          const indirect = /^(?:(?:go\s+run|make|bash|sh|node|python3?)\s+|(?=\.\/))(.+)/.exec(cmd);
          const imageCommand = indirect?.[1].split(/\s+/).some(token =>
            !token.startsWith("-") && /docker|(?:^|[_.:-])(?:image[s]?|container[s]?|build)(?:[_.:-]|$)/i.test(posix.basename(token)));
          if (imageCommand || /^skaffold\s+(?:run|build)\b/i.test(cmd)) unknown("Indirect build command");
          return;
        }
        if (/[;&|]|\x60/.test(build[1])) return unknown("Compound build command");
        const args = build[1].split(/\s+/).map(clean);
        let context, target, tag;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (/^(?:-f|--file|--dockerfile)$/.test(a)) target = args[++i];
          else if (/^(?:-f|--file|--dockerfile)=/.test(a)) target = a.slice(a.indexOf("=") + 1);
          else if (a === "--context") context = args[++i];
          else if (a.startsWith("--context=")) context = a.slice(10);
          else if (a === "-t" || a === "--tag") tag = args[++i];
          else if (a.startsWith("--tag=")) tag = a.slice(6);
          else if (/^(?:--platform|--target|--build-arg|--label|--output|--cache-from|--cache-to)$/.test(a)) i++;
          else if (!a.startsWith("-")) context = a;
        }
        const dir = relative(base, context);
        const artifact = add(target ? relative(base, target) : relative(dir, "Dockerfile"), dir);
        if (tag) tags.set(job + "#" + tag, artifact);
      }
      for (const step of root.steps) evaluate(step);
    }
    return { roots, excluded, unresolved, artifacts: [...artifacts.values()].map(a => ({
      ...a, status: a.builds.length ? "configured" : unresolved.length || !roots.length ? "unknown" : "not-detected",
      pullRequest: a.builds.some(b => !b.conditional && b.events.includes("pull_request")) ? "configured" : "unknown",
    })) };
  }
  function composeBuilders(candidates) {
    if (!candidates.size) return new Map();
    const built = new Map(), conflicting = new Set();
    for (const pipeline of pipelines.values()) {
      if (!pipeline.provider) continue;
      for (const step of pipeline.steps) {
        if (!step.command || step.guard === "disabled" || !/\bdocker(?:\s+|-)compose\s/.test(step.command)) continue;
        const base = relative(".", step.directory);
        const paths = [...step.command.matchAll(/(?:^|\s)(?:-f|--file)(?:=|\s+)("[^"]+"|'[^']+'|[^\s;&|]+)/g)]
          .map(m => relative(base, clean(m[1])));
        // If the invocation cannot be assigned to a literal location, it
        // cannot rule out runtime use of a candidate corroborated elsewhere.
        if (!base || paths.includes(null)) {
          for (const path of candidates) conflicting.add(path);
          continue;
        }
        if (!paths.length) {
          // A default-file invocation could operate on a CI-path candidate.
          for (const path of candidates) if (base === posix.dirname(path)) conflicting.add(path);
          continue;
        }
        const direct = /^docker(?:\s+|-)compose\s+(?:-f|--file)(?:=|\s+)("[^"]+"|'[^']+'|\S+)\s+(build|push)(?:\s|$)/.exec(step.command);
        const simple = direct && paths.length === 1 && !/[;&|\x60]/.test(step.command);
        for (const path of paths) {
          if (!candidates.has(path)) continue;
          if (!simple) conflicting.add(path);
          else if (direct[2] === "build" && !built.has(path)) built.set(path, { file: step.file, line: step.line, compose: path });
        }
      }
    }
    return new Map([...built].filter(([path]) => !conflicting.has(path)));
  }
  return { inspect, assess, composeBuilders };
}
