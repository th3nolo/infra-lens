import { evidenceTime } from "./performance.mjs";

// Only compare supplied data. No shell parsing, option discovery, file access or requests.
const opText = v => typeof v === "string" && v.trim().length > 0;
const opObject = v => v && typeof v === "object" && !Array.isArray(v);
const pinnedVersion = v => opText(v) && !/^(unknown|latest|head|main|master|dev|\*)$/i.test(v.trim()) &&
  !/[\s~^<>=*]/.test(v) && !/(^|\.)x(\.|$)/i.test(v);
const portValue = value => /^\d{1,5}$/.test(value) && Number(value) > 0 && Number(value) <= 65535;

function hostValue(value) {
  if (/^[\d.]+$/.test(value)) {
    const octets = value.split(".");
    return octets.length === 4 && octets.every(n => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) <= 255);
  }
  if (value.includes(":")) {
    if (!/^[0-9a-f:.]+$/i.test(value)) return false;
    try {
      // Use the standard URL parser for IPv6 syntax alone. Never connect.
      return new URL("http://[" + value + "]/").hostname.startsWith("[");
    } catch { return false; }
  }
  return value.length <= 253 && value.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function endpointValue(value) {
  const match = /^(?:\[([0-9a-f:.]+)\]|([^:]+)):(\d+)$/i.exec(value);
  return !!match && (!match[1] || match[1].includes(":")) && hostValue(match[1] || match[2]) && portValue(match[3]);
}

function checkOptionValue(rule, raw, errors) {
  const name = rule.name;
  if (rule.format === "switch") {
    if (raw !== true) errors.push(name + " does not accept a value");
    return;
  }
  const value = rule.prefix && opText(raw) && raw.startsWith(rule.prefix) ? raw.slice(rule.prefix.length) : raw;
  if (!opText(value) || /^(?:<[^>]*>|\$\{[^}]+\})$/.test(value)) errors.push(name + " needs a value");
  else if (rule.prefix && !raw.startsWith(rule.prefix)) errors.push(name + " needs prefix " + rule.prefix);
  else if (rule.format === "host" && !hostValue(value)) errors.push(name + " expects a host without a port");
  else if (rule.format === "port" && !portValue(value)) errors.push(name + " expects a port from 1 to 65535");
  else if (rule.format === "endpoint" && !endpointValue(value)) errors.push(name + " expects host:port or [IPv6]:port");
  else if (rule.choices && !rule.choices.includes(value)) errors.push(name + " has an unsupported value");
}

function inspectInputs(step, contract, errors, unknown) {
  const rules = new Map();
  if (!Array.isArray(contract.options)) return unknown.push("No option schema supplied");
  for (const rule of contract.options) {
    if (!opText(rule?.name) || rules.has(rule.name) ||
        !["switch", "host", "port", "endpoint", "value"].includes(rule.format) ||
        (rule.choices != null && (!Array.isArray(rule.choices) || !rule.choices.every(opText))) ||
        (rule.requires != null && !opText(rule.requires)) || (rule.prefix != null && !opText(rule.prefix)) ||
        ["required", "obsolete", "enabled"].some(k => rule[k] != null && typeof rule[k] !== "boolean")) {
      return errors.push("Malformed or duplicate contract option");
    }
    rules.set(rule.name, rule);
  }

  const supplied = new Map();
  const args = step.args || [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    const eq = token.indexOf("=");
    const name = eq < 0 ? token : token.slice(0, eq);
    const rule = rules.get(name);
    if (!name.startsWith("-") || !rule) {
      unknown.push("Argument outside the supplied contract · " + name);
      continue;
    }
    let value = eq >= 0 ? token.slice(eq + 1) : rule.format === "switch" ? true : undefined;
    if (value === undefined && args[i + 1] && !args[i + 1].startsWith("-")) value = args[++i];
    if (supplied.has(name)) unknown.push("Unresolved repeated option · " + name);
    supplied.set(name, value);
  }
  for (const [name, value] of Object.entries(step.settings || {})) {
    const rule = rules.get(name);
    if (name.startsWith("-") || !rule) {
      unknown.push("Setting outside the supplied contract · " + name);
      continue;
    }
    if (!opText(rule.consumer)) unknown.push(name + " has no established active consumer");
    if (rule.enabled == null) unknown.push(name + " feature state is unknown");
    if (rule.precedence === "overridden") errors.push(name + " is overridden");
    else if (rule.precedence !== "effective") unknown.push(name + " precedence is unknown");
    supplied.set(name, value);
  }
  for (const [name, rule] of rules) {
    if (!supplied.has(name)) {
      if (rule.required) errors.push("Missing required option " + name);
      continue;
    }
    if (rule.enabled === false) errors.push(name + " is disabled");
    if (rule.obsolete) errors.push(name + " is obsolete");
    if (rule.requires && supplied.get(rule.requires) !== true) errors.push(name + " requires " + rule.requires);
    checkOptionValue(rule, supplied.get(name), errors);
  }
  if (!supplied.size) unknown.push("No structured inputs to check");
}

function sameSettings(a = {}, b = {}) {
  return opObject(a) && opObject(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && a[key] === b[key]);
}

function checkObservation(step) {
  const run = step.observation;
  const check = step.verification;
  const asOf = evidenceTime(run?.observedAt);
  const unproven = reason => ({ result: "unknown", reason });
  const outcome = (pass, reason) => ({ result: pass ? "observed" : "failed", reason });
  if (run == null) return unproven("No observed run");
  if (!opText(run.source) || !Number.isFinite(asOf)) return unproven("Observation needs a source and timestamp");
  if (run.component !== step.component || run.version !== step.version || run.metric !== check.metric ||
      JSON.stringify(run.args ?? []) !== JSON.stringify(step.args ?? []) || !sameSettings(step.settings, run.settings)) {
    return unproven("Observation has a different component, version, metric or inputs");
  }
  if (step.args?.length && !Number.isInteger(run.exitCode)) return unproven("Command exit status is missing");
  if (run.exitCode != null && run.exitCode !== 0) return outcome(false, "Unsuccessful exit");
  if (check.kind === "freshness") {
    const age = (asOf - evidenceTime(run.newestAt)) / 1000;
    if (!Number.isFinite(age) || age < 0) return unproven("A ping cannot establish the age of the newest data");
    return outcome(age <= check.maxAgeSeconds, "Age " + age + " s at observation, limit " + check.maxAgeSeconds + " s");
  }
  if (check.kind === "progress") {
    const elapsed = (asOf - evidenceTime(run.windowStart)) / 1000;
    if (!(elapsed >= check.windowSeconds) || ![run.completed, run.pending].every(n => Number.isSafeInteger(n) && n >= 0)) {
      return unproven("Need completed and pending counts over the verification window");
    }
    if (!run.completed && !run.pending) return unproven("An idle queue cannot demonstrate processing");
    return outcome(run.completed > 0, run.completed + " completed, " + run.pending + " pending in " + elapsed + " s");
  }
  if (!opText(run.value)) return unproven("Missing outcome for " + check.metric);
  return outcome(run.value === check.expected, check.metric + " measured " + run.value + ", expected " + check.expected);
}

function operationShape(step) {
  const errors = [];
  if (step.status != null || step.validation != null) errors.push("Operation status is derived from the supplied contract and observation");
  const check = step.verification;
  if (![step.component, step.action, step.expectedOutcome, check?.method, check?.metric].every(opText) ||
      !Array.isArray(step.prerequisites) || !step.prerequisites.every(opText) || typeof step.disruptive !== "boolean") {
    errors.push("Supply component, prerequisites, action, disruption risk, expected outcome and verification method and metric");
  }
  if (step.disruptive && !opText(step.rollback)) errors.push("Disruptive steps require rollback guidance");
  if (step.args != null && (!Array.isArray(step.args) || !step.args.every(v => typeof v === "string"))) errors.push("Expected an argument vector");
  if (step.settings != null && (!opObject(step.settings) || !Object.values(step.settings).every(v => opText(v) || v === true))) {
    errors.push("Expected named settings with text or switch values");
  }
  if (step.observation != null && !opObject(step.observation)) errors.push("Expected a structured observation");
  if (check?.kind === "freshness") {
    if (!(Number.isFinite(check.maxAgeSeconds) && check.maxAgeSeconds > 0)) errors.push("Missing freshness limit");
  } else if (check?.kind === "progress") {
    if (!(Number.isFinite(check.windowSeconds) && check.windowSeconds > 0)) errors.push("Missing progress window");
  } else if (check?.kind !== "value" || !opText(check.expected)) errors.push("Specify freshness, progress or an expected value");
  return errors;
}

export function operationReview(input) {
  const step = opObject(input) ? input : {};
  const errors = operationShape(step);
  const unknown = [];
  const contract = step.contract;
  if (!pinnedVersion(step.version)) unknown.push("Target version unknown");
  else if (!["documentation", "schema", "parser", "help"].includes(contract?.kind) || !opText(contract?.source)) {
    unknown.push("No versioned documentation, schema, parser or supplied help contract");
  } else if (contract.version !== step.version || contract.component !== step.component) {
    unknown.push("Contract component or version does not match");
  } else if (!errors.length) inspectInputs(step, contract, errors, unknown);
  const validation = errors.length ? "invalid" : unknown.length ? "unknown" : "checked";
  const observation = validation === "checked" ? checkObservation(step) : { result: "unknown" };
  const status = validation === "invalid" ? "invalid" : validation === "unknown" ? "suggested"
    : observation.result === "unknown" ? "checked" : observation.result;
  const reason = [...errors, ...unknown, observation.reason].filter(opText).join(" · ");
  const summary = [
    status, "Input validation " + validation, step.component, step.version || "version unknown",
    step.prerequisites?.length && Array.isArray(step.prerequisites) && "Requires " + step.prerequisites.join(", "),
    step.action, step.args && "Arguments " + JSON.stringify(step.args), step.settings && "Settings " + JSON.stringify(step.settings),
    step.expectedOutcome, step.verification?.method, step.verification?.metric,
    step.verification?.kind === "freshness" && "Maximum age " + step.verification.maxAgeSeconds + " s",
    step.verification?.kind === "progress" && "Progress window " + step.verification.windowSeconds + " s",
    step.verification?.kind === "value" && "Expected " + step.verification.expected,
    step.rollback && "Rollback · " + step.rollback,
    contract?.source && [contract.kind, contract.component, contract.version, contract.source].filter(opText).join(" "),
    step.observation?.source, step.observation?.observedAt, reason,
  ].filter(opText).join(" · ");
  return { status, validation, observation: observation.result, reason, errors, summary };
}

export function operationErrors(item) {
  if (item.operation === undefined) return [];
  return operationReview(item.operation).errors.map(message => item.id + " operation · " + message);
}
