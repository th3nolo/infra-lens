// These readers consume *cited lines* from reviewed snapshots, never arbitrary
// workspaces, evaluated CI, remote metadata, or the output of a build.
const goMod = /(?:^|\/)go\.mod$/;
const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const rootOf = path => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";

function goPin(path, text) {
  if (path === ".go-version") return /^(\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (path === "Makefile") return /^GO_VERSION \?= (\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (goMod.test(path)) return /^toolchain go(\d+\.\d+\.\d+)$/.exec(text)?.[1];
}
function rustPin(path, text) {
  if (path === "rust-toolchain.toml") return /^channel = "(\d+\.\d+(?:\.\d+)?)"$/.exec(text)?.[1];
}

function go(files, emit) {
  const modules = files.filter(f => goMod.test(f.path));
  let complete = modules.some(f => f.path === "go.mod");
  for (const {path, lines} of modules) {
    const root = rootOf(path);
    const found = [];
    for (const site of lines) {
      const pkg = /^module (\S+)$/.exec(site.text)?.[1];
      const minimum = /^go (\d+\.\d+(?:\.\d+)?)$/.exec(site.text)?.[1];
      const pin = goPin(path, site.text);
      if (pkg) found.push(emit(site, "package", pkg, {root}));
      if (minimum) found.push(emit(site, "minimum", minimum, {root}));
      if (pin) found.push(emit(site, "toolchain", pin, {root}));
      // Only an exact, direct requirement at the selected root is eligible.
      const dep = /^\s+(\S+) (v[^\s]+)( \/\/ indirect)?$/.exec(site.text);
      const local = /^\s+(\S+) => (\.\.?\/\S+)$/.exec(site.text);
      if (local) emit(site, "local_replacement", local[1], {root, location: local[2]});
      if (dep) emit(site, dep[3] ? "indirect" : "requires", dep[1], {root, version: dep[2]});
    }
    complete &&= ["package", "minimum", "toolchain"].every(k => found.filter(x => x === k).length === 1);
  }
  let source = false, consumer = false;
  for (const {path, lines} of files) {
    for (const site of lines) {
      const pin = goPin(path, site.text);
      if (pin && !goMod.test(path)) {
        emit(site, "toolchain", pin, {root: ".", profile: path === "Makefile" ? "build_default" : "version_file"});
        source = true;
      }
      if (!workflow.test(path)) continue;
      const read = lines.find(x => /^\s*run: echo "goversion=\$\(cat \.go-version\)"/.test(x.text));
      if (read && read.line < site.line && site.text.trim() === "go-version: $" + "{{ steps.goversion.outputs.goversion }}") {
        emit(read, "ci_input", ".go-version");
        emit(site, "ci_selector", ".go-version");
        consumer = true;
      } else if (site.text.trim() === "go-version-file: go.mod") {
        emit(site, "ci_selector", "go.mod");
        consumer = true;
      }
    }
  }
  return complete && source && consumer;
}

function rust(files, emit) {
  let workspace = false, minimum = false, channel = false, consumer = false;
  for (const {path, lines} of files) {
    const root = rootOf(path);
    let section;
    for (const site of lines) {
      const text = site.text.trim();
      if (/^\[.+\]$/.test(text)) section = text;
      const pin = rustPin(path, text);
      if (pin && section === "[toolchain]") {
        emit(site, "toolchain", pin, {root, profile: "channel"});
        channel = true;
      }
      if (path === "Cargo.toml" && section === "[workspace]" && text.startsWith("members = ")) {
        emit(site, "workspace_members", text.slice(10), {root});
        workspace = true;
      }
      if (path === "Cargo.toml" && section === "[workspace.package]") {
        const value = /^rust-version = "(\d+\.\d+(?:\.\d+)?)"$/.exec(text)?.[1];
        if (value) {
          emit(site, "minimum", value, {root});
          minimum = true;
        }
      }
      if (path.endsWith("/Cargo.toml") && section === "[package]") {
        const name = /^name = "([^"]+)"$/.exec(text)?.[1];
        if (name) emit(site, "package", name, {root});
        if (text === "rust-version = { workspace = true }") emit(site, "inherits_minimum", "workspace", {root});
      }
      if (path.endsWith(".toml") && text.startsWith("[target.")) emit(site, "platform", text, {root});
      if (!workflow.test(path)) continue;
      const target = /^run: cargo \S+ .* --target ([\w-]+)(?: |$)/.exec(text)?.[1];
      if (target) emit(site, "build_target", target, {profile: "ci"});
      if (text === 'field: "workspace.package.rust-version"') {
        emit(site, "ci_selector", "workspace.package.rust-version", {profile: "minimum"});
        consumer = true;
      }
      if (text === "run: rustup show") emit(site, "ci_probe", "rustup show");
    }
  }
  return workspace && minimum && channel && consumer;
}

const readers = new Map([["go", {observe: go, pin: goPin}], ["rust", {observe: rust, pin: rustPin}]]);
export function inspect(adapter, files) {
  const facts = [];
  const add = (site, kind, value, extra) => {
    facts.push({kind, value, evidence: site.id, ...extra});
    return kind;
  };
  const reader = readers.get(adapter);
  const complete = reader?.observe(files, add) ?? false;
  return {facts, supported: !!reader, complete};
}
export function readPin(adapter, path, text) {
  return readers.get(adapter)?.pin(path, text);
}
