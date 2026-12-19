import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { posix } from "node:path";
import { cases, verifyRepo } from "../golden-regression/sources.mjs";
import { readReviewedBlob } from "../golden-regression/git-fixtures.mjs";

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
export const witnesses = read("./witnesses.json");
const corpus = read("../oss-regression/corpus.json");
const kvm = cases.graphs.find(c => c.id === "linux-kvm");
assert.equal(witnesses.linux.repository, kvm.repository);
assert.equal(witnesses.linux.revision, kvm.revision);
for (const [file, hash] of Object.entries(kvm.blobs)) assert.equal(witnesses.linux.files[file].blob, hash);
for (const [record, id] of [[witnesses.cargo, "rg"], [witnesses.sqlite, "sqlite"]]) {
  const { repo, sha, tree } = corpus.find(p => p.id === id);
  assert.deepEqual([record.repository, record.revision, record.tree], [repo, sha, tree]);
}

export function verifyWitnesses(kernelRoot, ossRoot, pins = witnesses) {
  let blobs = 0, spans = 0;
  for (const [key, pin] of Object.entries(pins)) {
    const root = key === "linux" ? kernelRoot : ossRoot;
    verifyRepo(root, pin);
    for (const [file, { blob, sites }] of Object.entries(pin.files)) {
      const bytes = readReviewedBlob(root, pin.revision, file, blob);
      const lines = bytes.toString("utf8").split(/\r?\n/);
      blobs++;
      for (const [line, excerpt] of Object.values(sites)) {
        assert.equal(lines.slice(line - 1, line - 1 + excerpt.split("\n").length).join("\n"), excerpt,
          "Source span mismatch at " + file + ":" + line);
        spans++;
      }
    }
  }
  return { blobs, spans };
}

function sites({ files }) {
  const result = {};
  for (const [file, { blob, sites }] of Object.entries(files)) {
    for (const [name, [line, excerpt]] of Object.entries(sites)) {
      assert.ok(!Object.hasOwn(result, name), "ambiguous citation");
      result[name] = { file, blob, line, endLine: line + excerpt.split("\n").length - 1, excerpt };
    }
  }
  return result;
}

const gate = (key, is, domain = [is]) => ({ key, is, domain });
const step = (kind, to, evidence, conditions = [], basis = "declared") =>
  ({ kind, to, basis, evidence, conditions });
function fixture(adapter, { repository, revision, tree }, site, platform, facts, routes, complete = true) {
  return { schemaVersion: 1, adapter, source: { repository, revision, tree, ...site },
    config: { kind: "synthetic", platform, complete, facts }, targets: routes.map(r => r.target), routes };
}

// Closed examples of the two x86 routes. No Kconfig solver or Make execution.
// kvm-y is a member list even when the enclosing composite is a module.
function linux(value, overrides = {}, complete = true) {
  const w = sites(witnesses.linux);
  const platform = "x86_64-linux";
  const directory = posix.dirname(w.include.file);
  const binding = w.binding.excerpt.split("?=")[1].trim();
  const object = posix.join(directory, binding, "kvm_main.o");
  assert.equal(object.replace(/\.o$/, ".c"), w.kvmSource.file);
  const tristate = ["y", "m", "n"];
  const facts = { SRCARCH: "x86", srctree: "root", KVM: binding, CONFIG_MODULES: "y",
    CONFIG_KVM: value, CONFIG_KVM_X86: value, ...overrides };
  const routes = ["y", "m"].map(flag => {
    const builtin = flag === "y";
    const target = builtin ? "vmlinux" : directory + "/kvm.ko";
    return { target, mode: builtin ? "built-in" : "module", platform, complete: true, steps: [
      step("compile", object, [w.include, w.binding, w.member], [gate("srctree", "root"), gate("KVM", binding)], "inferred"),
      step("member", directory + "/kvm.o", [w.member]),
      step("target", builtin ? "x86 built-in" : "x86 modules", [w.directory, w.core],
        [gate("SRCARCH", "x86"), gate("CONFIG_KVM", flag, tristate), gate("CONFIG_KVM_X86", flag, tristate)]),
      step("artifact", target, [w.core], builtin ? [] : [gate("CONFIG_MODULES", "y", ["y", "n"])], "inferred"),
    ] };
  });
  return fixture("kbuild/1", witnesses.linux, w.kvmSource, platform, facts, routes, complete);
}

// The effective unit facts refer to this binary's dependency graph. Workspace
// membership alone cannot enable a feature on the binary's path.
function cargo(state, scope = "bin") {
  const w = sites(witnesses.cargo);
  const platform = "x86_64-unknown-linux-gnu";
  const feature = key => gate(key, "on", ["on", "off"]);
  const facts = { invocation: scope, profile: "release", "rg:pcre2": state, "grep:pcre2": state,
    "grep:dep:grep-pcre2": state };
  const library = step("compile", "grep-pcre2:lib", [w.library, w.module, w.matcher], [], "inferred");
  const routes = [{ target: "rg", mode: "binary", platform, complete: true,
    packageIntent: { destination: "usr/bin/rg", evidence: [w.deb, w.asset] },
    steps: [
      library,
      step("member", "grep:lib", [w.optional, w.forward, w.reexport],
        [feature("grep:dep:grep-pcre2"), feature("grep:pcre2")]),
      step("target", "ripgrep:bin:rg", [w.rootDep, w.feature, w.search, w.use], [feature("rg:pcre2"), gate("invocation", scope)]),
      step("artifact", "rg", [w.bin], [gate("profile", "release")]),
    ] }];
  if (scope === "workspace") routes.push({
    target: "grep-pcre2:rlib", mode: "library", platform, complete: true, steps: [
      library, step("target", "workspace:grep-pcre2", [w.workspace], [gate("invocation", "workspace")]),
      step("artifact", "grep-pcre2:rlib", [w.library], [], "inferred"),
    ],
  });
  return fixture("cargo/1", witnesses.cargo, w.rustSource, platform, facts, routes, state !== null);
}

function testOnly() {
  const w = sites(witnesses.cargo);
  const platform = "x86_64-unknown-linux-gnu";
  // A distinct root is only a declaration. Exclusion also needs a closed
  // unit graph ruling out include! or another path from the binary.
  const key = "rg:includes:" + w.testSource.file;
  return fixture("cargo/1", witnesses.cargo, w.testSource, platform, { [key]: "no" }, [
    { target: "rg", mode: "binary", platform, complete: true, steps: [
      step("compile", "rg:crate-input", [w.integration, w.bin], [gate(key, "yes", ["yes", "no"])], "inferred"),
      step("target", "ripgrep:bin:rg", [w.bin]), step("artifact", "rg", [w.bin]),
    ] },
  ]);
}

function generator() {
  const w = sites(witnesses.sqlite);
  const platform = "x86_64-linux";
  return fixture("make-generator/1", witnesses.sqlite, w.date, platform, { USE_AMALGAMATION: "1" }, [
    { target: "libsqlite3$(T.lib)", mode: "archive", platform, complete: false, steps: [
      step("generate", "sqlite3.c", [w.src, w.copy, w.generate, w.template], [gate("USE_AMALGAMATION", "1")]),
      step("compile", "sqlite3.o", [w.object]),
      step("target", "lib", [w.choice, w.direct, w.composite, w.objects]),
      step("artifact", "libsqlite3$(T.lib)", [w.library, w.archive], [gate("T.lib", ".a")]),
    ] },
  ]);
}

export function examples() {
  return {
    "linux-builtin": linux("y"), "linux-module": linux("m"), "linux-disabled": linux("n"),
    "linux-partial": linux("n", {}, false), "linux-unresolved": linux("y", { KVM: "$(OTHER)" }),
    "cargo-on": cargo("on"), "cargo-off": cargo("off"), "cargo-missing": cargo(null),
    "cargo-workspace": cargo("off", "workspace"), "cargo-test": testOnly(), "sqlite-generator": generator(),
  };
}
