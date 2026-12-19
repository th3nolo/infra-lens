import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { examples, verifyWitnesses, witnesses } from "./fixtures.mjs";
import { evaluate } from "./selection.mjs";

const script = fileURLToPath(new URL("./replay.mjs", import.meta.url));
const run = (...args) => execFileSync(process.execPath, [script, ...args], { encoding: "utf8" });
const example = id => structuredClone(examples()[id]);
const result = id => evaluate(example(id));
const first = input => evaluate(input).targets[0];
const keys = report => report.targets.map(t => [t.target, t.selection.status]);

test("real replay is byte stable and keeps every source-only projection unmeasured", () => {
  const bytes = run();
  assert.equal(run(), bytes);
  const { verification, results } = JSON.parse(bytes);
  assert.equal(verification.kind, "recorded-excerpts");
  assert.equal(Object.keys(results).length, 11);
  for (const report of Object.values(results)) {
    assert.equal(report.config.kind, "synthetic");
    assert.match(report.configDigest, /^[a-f0-9]{64}$/);
    for (const { selection, measured } of report.targets) {
      assert.equal(measured.sourceIn.shipment, "unverified");
      assert.ok(Object.values(measured.stages).every(s => s.status === "unknown"));
      let from = report.source.file;
      for (const edge of selection.path) {
        assert.equal(edge.from, from);
        assert.ok(edge.evidence.length);
        for (const site of edge.evidence) {
          assert.match(site.blob, /^[a-f0-9]{40}$/);
          assert.equal(site.endLine, site.line + site.excerpt.split("\n").length - 1);
        }
        from = edge.to;
      }
    }
  }
});

const roots = [process.env.SELECTION_LINUX_ROOT, process.env.SELECTION_OSS_ROOT];
test("offline verifier checks all revision, tree, blob and span bindings", {
  skip: roots.every(x => !x) && "Set SELECTION_LINUX_ROOT and SELECTION_OSS_ROOT to local pinned stores",
}, () => {
  assert.ok(roots.every(Boolean));
  const report = JSON.parse(run("--verify", ...roots));
  assert.deepEqual(report.verification, { kind: "verified-blobs", blobs: 16, spans: 35 });
  assert.deepEqual(report.results, JSON.parse(run()).results);
  for (const field of ["revision", "tree", "blob", "line", "excerpt"]) {
    const bad = structuredClone(witnesses);
    const file = bad.linux.files["virt/kvm/kvm_main.c"];
    if (field === "blob") file.blob = "0".repeat(40);
    else if (field === "line") file.sites.kvmSource[0]++;
    else if (field === "excerpt") file.sites.kvmSource[1] += "!";
    else bad.linux[field] = "0".repeat(40);
    assert.throws(() => verifyWitnesses(...roots, bad), Error, field);
  }
});

test("one Linux source takes the built-in, module and disabled routes", () => {
  const [builtin, module, disabled] = ["linux-builtin", "linux-module", "linux-disabled"].map(result);
  const ko = "arch/x86/kvm/kvm.ko";
  assert.deepEqual(keys(builtin), [[ko, "excluded"], ["vmlinux", "selected"]]);
  assert.deepEqual(keys(module), [[ko, "selected"], ["vmlinux", "excluded"]]);
  assert.deepEqual(keys(disabled), [[ko, "excluded"], ["vmlinux", "excluded"]]);
  for (const r of [module, disabled]) assert.deepEqual(r.source, builtin.source);
  assert.equal(builtin.source.blob, "6ca7a1045bbb75dfbd9195b348c3d03a83578a86");
  assert.equal(new Set([builtin, module, disabled].map(r => r.configDigest)).size, 3);
  assert.equal(module.targets[0].selection.path[0].to, "virt/kvm/kvm_main.o");
  assert.deepEqual(module.targets[0].selection.path[2].evidence.map(s => s.line), [8, 35]);
});

for (const [name, mutate, reason] of [
  ["missing inner gate", x => delete x.config.facts.CONFIG_KVM_X86, "missing_fact"],
  ["missing directory gate", x => delete x.config.facts.CONFIG_KVM, "missing_fact"],
  ["unexpanded include", x => x.config.facts.srctree = "$(UNKNOWN)", "unmodeled_value"],
  ["wrong platform", x => x.config.platform = "aarch64-linux", "platform_mismatch"],
  ["incomplete graph", x => x.routes[0].complete = false, "partial_model"],
  ["partial capture", x => x.config.complete = false, "partial_configuration"],
  ["unscanned requested target", x => x.routes.pop(), "missing_target"],
]) {
  test(name + " cannot certify a union exclusion", () => {
    const input = example("linux-disabled");
    mutate(input);
    const r = evaluate(input);
    assert.deepEqual(r.union, { status: "unknown", complete: false });
    assert.ok(r.targets.some(t => t.selection.gaps.some(g => g.code === reason)));
  });
}

test("an unresolved Make override does not silently use the declared default", () => {
  const r = result("linux-unresolved");
  assert.equal(r.union.status, "unknown");
  assert.ok(r.targets.every(t => t.selection.gaps.some(g => g.key === "KVM")));
});

test("Cargo uses effective unit features and scopes each target independently", () => {
  assert.deepEqual(keys(result("cargo-on")), [["rg", "selected"]]);
  assert.deepEqual(keys(result("cargo-off")), [["rg", "excluded"]]);
  assert.deepEqual(keys(result("cargo-missing")), [["rg", "unknown"]]);
  assert.deepEqual(keys(result("cargo-workspace")), [["grep-pcre2:rlib", "selected"], ["rg", "excluded"]]);
  assert.deepEqual(keys(result("cargo-test")), [["rg", "excluded"]]);
  const input = example("cargo-on");
  delete input.config.facts["grep:dep:grep-pcre2"];
  assert.equal(first(input).selection.status, "unknown");
});

test("an affirmative target never hides incomplete union coverage", () => {
  const input = example("cargo-on");
  input.targets.push("another-unit");
  assert.deepEqual(evaluate(input).union, { status: "selected", complete: false });
});

test("ambiguous, unpinned or uncited routes and empty domains fail closed", () => {
  for (const mutate of [
    x => x.source.blob = "HEAD", x => x.source.revision = "main", x => x.source.endLine++,
    x => x.config.kind = "captured", x => x.config.complete = "true",
    x => x.targets.push(x.targets[0]), x => x.routes.push(x.routes[0]),
    x => x.routes[0].steps.at(-1).to = "other", x => x.routes[0].steps[0].evidence = [],
    x => x.routes[0].steps[1].conditions[0].domain = [],
  ]) {
    const input = example("cargo-on");
    mutate(input);
    assert.throws(() => evaluate(input));
  }
});

// All receipt bytes below are test doubles. No upstream compilation or publication.
const hex = x => x.repeat(64);
function proofs(id = "cargo-on", kind = "synthetic") {
  const input = example(id);
  if (kind === "captured") Object.assign(input.config, { kind, captureDigest: hex("0") });
  const target = input.targets[0];
  const build = { target, buildUid: "test-run-1", artifactDigest: hex("1"), objectDigest: hex("2"), packageDigest: hex("3") };
  const { repository, revision, file, blob } = input.source;
  const identity = { repository, revision, file, blob, platform: input.config.platform,
    configDigest: evaluate(input).configDigest, target, buildUid: build.buildUid, artifactDigest: build.artifactDigest };
  input.builds = [build];
  input.receipts = [["compile", "compiled"], ["link", "retained"], ["package", "included"], ["ship", "shipped"]]
    .map(([stage, outcome], i) => ({ identity: { ...identity }, kind, stage, outcome,
      subjectDigest: i < 2 ? build.objectDigest : build.packageDigest,
      location: "test/" + stage, evidenceDigest: hex(String(i + 4)) }));
  return input;
}

test("stdin evaluates a renamed synthetic projection without name-specific dispatch", () => {
  const input = example("cargo-on");
  input.source.repository = "test-only/alias";
  input.adapter = "example/2";
  const proc = spawnSync(process.execPath, [script, "--stdin"], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(proc.status, 0, proc.stderr);
  assert.deepEqual(JSON.parse(proc.stdout), evaluate(input));
  assert.equal(first(input).selection.status, "selected");
});

test("synthetic observations retain the simulation label at every boundary", () => {
  const measured = first(proofs()).measured;
  assert.ok(Object.values(measured.stages).every(s => s.status === "simulated"));
  assert.equal(measured.sourceIn.shipment, "simulated");
});

test("the captured contract joins all stages only on matching identities", () => {
  const input = proofs("cargo-on", "captured");
  assert.equal(first(input).measured.sourceIn.shipment, "observed");
  const previous = first(input).measured;
  for (const { stage } of input.receipts) {
    const copy = structuredClone(input);
    copy.receipts = copy.receipts.filter(r => r.stage !== stage);
    const measured = first(copy).measured;
    assert.equal(measured.stages[stage].status, "unknown");
    assert.equal(measured.sourceIn.shipment, "unverified");
    for (const key of Object.keys(previous.stages)) {
      if (key !== stage) assert.deepEqual(measured.stages[key], previous.stages[key]);
    }
  }
});

for (const key of ["repository", "revision", "file", "blob", "configDigest", "platform", "target", "buildUid", "artifactDigest"]) {
  test("a receipt from another " + key + " cannot establish retention", () => {
    const input = proofs();
    input.receipts[1].identity[key] = "other";
    const report = evaluate(input);
    assert.equal(report.rejected.length, 1);
    assert.equal(report.targets[0].measured.stages.link.status, "unknown");
    assert.equal(report.targets[0].measured.sourceIn.shipment, "unverified");
  });
}

test("different object, package, origin or unpinned build defeats the join", () => {
  const input = proofs();
  input.receipts[1].subjectDigest = hex("a");
  input.receipts[2].subjectDigest = hex("b");
  input.receipts[3].kind = "captured";
  assert.equal(evaluate(input).rejected.length, 3);
  delete input.builds;
  assert.ok(evaluate(input).rejected.every(r => r.code === "no_matching_build"));
});

test("compiled then discarded, or retained then omitted, never counts as shipped", () => {
  const input = proofs();
  input.receipts[1].outcome = "discarded";
  const { stages, sourceIn } = first(input).measured;
  assert.equal(stages.compile.outcome, "compiled");
  assert.equal(stages.link.outcome, "discarded");
  assert.equal(stages.ship.outcome, "shipped");
  assert.ok(Object.values(sourceIn).every(s => s === "unverified"));
  input.receipts[1].outcome = "retained";
  input.receipts[2].outcome = "omitted";
  assert.deepEqual(first(input).measured.sourceIn, { artifact: "simulated", package: "unverified", shipment: "unverified" });
});

test("matching contradictory proofs block promotion and survive reordering", () => {
  const input = proofs();
  input.receipts.push({ ...input.receipts[1], evidenceDigest: hex("a"), outcome: "discarded" });
  const report = evaluate(input);
  assert.equal(report.targets[0].measured.stages.link.status, "conflict");
  assert.equal(report.targets[0].measured.sourceIn.shipment, "conflict");
  input.receipts.reverse();
  input.receipts.push(input.receipts[0]);
  assert.equal(JSON.stringify(evaluate(input)), JSON.stringify(report));
});

test("selection and contradictory direct evidence remain inspectable separately", () => {
  const row = first(proofs("cargo-off"));
  assert.equal(row.selection.status, "excluded");
  assert.equal(row.measured.stages.link.outcome, "retained");
  assert.equal(row.measured.sourceIn.artifact, "conflict");
});

test("SQLite generator cannot be bypassed with a binary receipt", () => {
  const input = proofs("sqlite-generator");
  const report = evaluate(input);
  assert.equal(report.union.status, "unknown");
  assert.ok(report.targets[0].selection.gaps.some(g => g.code === "unsupported_generator"));
  assert.equal(report.rejected.length, 4);
  assert.equal(report.targets[0].measured.sourceIn.shipment, "unverified");
});

test("wire ordering and input order preserve the report", () => {
  const input = example("linux-builtin");
  const original = JSON.stringify(evaluate(input));
  input.targets.reverse();
  input.routes.reverse();
  input.config.facts = Object.fromEntries(Object.entries(input.config.facts).reverse());
  assert.equal(JSON.stringify(evaluate(input)), original);
});

for (const [gap, mutate] of [
  ["platform_mismatch", x => x.routes[0].platform = "unrelated-platform"],
  ["missing_target", x => x.routes = []],
]) {
  test("a matching digest cannot repair " + gap, () => {
    const input = proofs();
    mutate(input);
    const report = evaluate(input);
    assert.equal(report.rejected.length, 4);
    assert.ok(report.rejected.every(r => r.code === gap));
    assert.equal(report.targets[0].measured.sourceIn.artifact, "unverified");
  });
}

test("a retained object and a denial of its compilation are an explicit contradiction", () => {
  const input = proofs();
  input.receipts[0].outcome = "not_compiled";
  const measured = first(input).measured;
  assert.equal(measured.sourceIn.artifact, "conflict");
  assert.ok(measured.conflicts.includes("retained_without_compilation"));
});

test("a checked-in test root requires closed unit membership to exclude it from a binary", () => {
  const input = example("cargo-test");
  delete input.config.facts["rg:includes:tests/tests.rs"];
  assert.equal(first(input).selection.status, "unknown");
});

test("a package declaration and a release asset cannot fill in a package receipt", () => {
  const { selection, measured } = first(example("cargo-on"));
  assert.equal(selection.packageIntent.destination, "usr/bin/rg");
  assert.deepEqual(selection.packageIntent.evidence.map(s => s.line), [94, 97]);
  assert.equal(measured.stages.package.status, "unknown");
  assert.equal(measured.sourceIn.package, "unverified");
});

test("compiled only is not proof of link, packaging or shipment", () => {
  const input = proofs();
  input.receipts = input.receipts.slice(0, 1);
  const { stages, sourceIn } = first(input).measured;
  assert.equal(stages.compile.outcome, "compiled");
  for (const key of ["link", "package", "ship"]) assert.equal(stages[key].status, "unknown");
  assert.ok(Object.values(sourceIn).every(s => s === "unverified"));
});

test("local conventions are explicitly identified, with missing facts visible on the path", () => {
  const row = first(example("linux-unresolved"));
  assert.equal(row.selection.path[0].basis, "inferred");
  assert.equal(row.selection.path[0].truth, null);
  assert.equal(row.selection.path.at(-1).basis, "inferred");
  assert.equal(first(example("sqlite-generator")).selection.path[0].truth, null);
});

test("stage names and git object IDs cannot be coerced from arrays", () => {
  const input = proofs();
  input.receipts[0].stage = ["compile"];
  assert.throws(() => evaluate(input));
  const unpinned = example("linux-builtin");
  unpinned.source.revision = [unpinned.source.revision];
  assert.throws(() => evaluate(unpinned));
});

test("one path at one revision cannot cite two blobs or contradictory lines", () => {
  for (const field of ["blob", "revision", "excerpt"]) {
    const input = example("linux-module");
    const ref = structuredClone(input.routes[0].steps.at(-1).evidence[0]);
    input.routes[0].steps.at(-1).evidence[0] = ref;
    ref[field] = field === "excerpt" ? "different" : "0".repeat(40);
    assert.throws(() => evaluate(input), /conflicting source|mixed source/);
  }
});

test("a conflicting predicate is a model gap, not an exclusion", () => {
  const input = example("linux-disabled");
  input.routes[0].steps[2].conditions.push({ key: "CONFIG_KVM", is: "m", domain: ["m", "n", "y"] });
  const { union, targets } = evaluate(input);
  assert.equal(union.status, "unknown");
  assert.ok(targets.some(t => t.selection.gaps.some(g => g.code === "contradictory_condition")));
});

test("a change of profile or invocation requires a new projection", () => {
  for (const [key, change] of [["profile", "deb"], ["invocation", "workspace"]]) {
    const input = proofs();
    input.config.facts[key] = change;
    const report = evaluate(input);
    assert.equal(report.union.status, "unknown");
    assert.equal(report.rejected.length, 4);
    assert.ok(report.rejected.every(r => r.fields.includes("configDigest")));
  }
});

test("all 256 combinations of missing, positive, negative and conflicting stage evidence", () => {
  const input = proofs();
  const positives = input.receipts;
  const negative = ["not_compiled", "discarded", "omitted", "withheld"];
  for (let mask = 0; mask < 256; mask++) {
    const states = positives.map((_, i) => (mask >> (2 * i)) & 3);
    input.receipts = [];
    for (const [i, receipt] of positives.entries()) {
      if (states[i] & 1) input.receipts.push(receipt);
      if (states[i] & 2) input.receipts.push({ ...receipt, outcome: negative[i], evidenceDigest: hex("abcd"[i]) });
    }
    const { sourceIn } = first(input).measured;
    for (const [index, key] of ["artifact", "package", "shipment"].entries()) {
      const positive = states.slice(0, index + 2).every(s => s === 1);
      assert.equal(sourceIn[key] === "simulated", positive, key + " " + states);
    }
  }
});
