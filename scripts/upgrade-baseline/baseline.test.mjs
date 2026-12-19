import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { proposed } from "./baseline.mjs";
import { compare } from "./retrospective.mjs";

const read = file => JSON.parse(readFileSync(new URL(file + ".json", import.meta.url)));
const before = name => read("proposed/" + name);
const key = name => read("held-out/" + name + "/key");
const ledger = name => read("held-out/" + name + "/receipts");
const node = (query, id = query.policy.requests[0].subject) => proposed(query).nodes.find(n => n.label === id);
const file = (branch, name) => branch.files.find(f => f.path === name);
const receipt = (history, number) => history.receipts.find(r => r.number === number);
const checked = (name, history) => compare(proposed(before(name)), key(name), history).comparisons;

for (const [name, manifest, pin] of [["etcd", "go.mod", ".go-version"], ["uv", "Cargo.toml", "rust-toolchain.toml"]]) {
  test(name + " proposal is stable under permutations and has no inferred ordering", () => {
    const input = before(name);
    const result = proposed(input);
    assert.equal(result.coverage, "observed");
    assert.deepEqual(result.edges, []);
    for (const n of result.nodes) {
      assert(n.evidence.length);
      assert([...n.evidence, ...n.facts.map(f => f.evidence)].every(id => result.evidence[id]));
      assert.equal(n.effectiveEnvironment, null);
      assert.equal(n.downstreamRelease, null);
    }
    input.policy.requests.reverse();
    for (const b of input.inventory.reverse()) {
      for (const f of b.files.reverse()) f.lines.reverse();
    }
    assert.equal(JSON.stringify(proposed(input)), JSON.stringify(result));
  });

  test(name + " loses support on removal of manifest, selector or CI evidence", () => {
    for (const match of [f => f.path === manifest, f => f.path === pin, f => f.path.startsWith(".github/")]) {
      const q = before(name);
      const branch = q.inventory[0];
      branch.files = branch.files.filter(f => !match(f));
      assert.equal(node(q).status, "unknown");
      assert.equal(node(q).reason, "missing_observation");
      assert(node(q).need);
      assert.equal(node(q).current, null);
      assert.equal(proposed(q).coverage, "partial");
    }
  });

  test(name + " refuses later snapshots or retrospective fields at the proposed boundary", () => {
    const q = before(name);
    const later = ledger(name).receipts[0];
    assert.throws(() => proposed({...q, receipts: [later]}), /unexpected/);
    q.inventory[0].receipt = later;
    assert.throws(() => proposed(q), /unexpected/);
    delete q.inventory[0].receipt;
    q.inventory[0].commit = later.merge;
    q.inventory[0].committedAt = later.committedAt;
    assert.throws(() => proposed(q), /cutoff/);
  });

  test(name + " handles already pinned, conflicting targets and a missing requested branch", () => {
    const q = before(name);
    const request = q.policy.requests[0];
    const original = request.target;
    request.target = node(q).current;
    assert.equal(node(q).status, "satisfied");
    q.policy.requests.push({...request, target: original});
    assert.equal(node(q).reason, "conflicting_targets");
    assert.equal(node(q).target, null);
    q.inventory.shift();
    assert.equal(node(q).reason, "missing_branch");
    assert.equal(node(q).base, null);
  });

  test(name + " retrospective refuses mismatched ancestry and abstains on missing or partial receipts", () => {
    const raw = ledger(name);
    const change = raw.receipts[0];
    change.base = change.head;
    assert.throws(() => checked(name, raw), /merge parent/);
    change.base = change.parents[0];
    const selected = change.changes.shift();
    assert.equal(checked(name, raw)[0].status, "unknown");
    change.changes.unshift(selected);
    raw.receipts.push(structuredClone(change));
    assert.throws(() => checked(name, raw), /ambiguous duplicate/);
    raw.receipts.pop();
    raw.receipts.shift();
    assert.equal(checked(name, raw)[0].reason, "missing_receipt");
  });
}

test("only independently corroborated publishers enter coordination", () => {
  const q = before("etcd");
  const result = proposed(q);
  assert.equal(result.nodes.length, 6);
  assert.equal(result.nodes.flatMap(n => n.facts).filter(f => f.kind === "package").length, 31);
  const core = result.nodes.filter(n => n.basis === "coordinate");
  assert.equal(core.length, 3);
  assert(core.every(n => n.evidence.some(id => result.evidence[id].kind === "ancestor_tag")));
  assert.deepEqual(node(q, "etcd-io/raft@main").sources, ["etcd-io/etcd@main"]);
  assert.deepEqual(node(q, "etcd-io/bbolt@release-1.3").sources,
    ["etcd-io/etcd@release-3.4", "etcd-io/etcd@release-3.5"]);
  assert(node(q, "etcd-io/etcd@release-3.5").facts.some(f => f.kind === "local_replacement"));
  const peer = q.inventory.find(s => s.repo === "etcd-io/raft");
  q.inventory.push({...structuredClone(peer), repo: "etcd-io/unrelated"});
  assert.equal(node(q, "etcd-io/unrelated@main").reason, "no_scope");
  const duplicate = {...structuredClone(peer), branch: "other"};
  q.inventory.push(duplicate);
  assert.equal(node(q, "etcd-io/raft@main").reason, "ambiguous_publisher");
  assert.equal(node(q, "etcd-io/raft@other").target, null);
  q.inventory.pop();
  peer.tags.length = 0;
  assert.equal(node(q, "etcd-io/raft@main").reason, "no_scope");
  q.policy.coordination = [];
  assert(proposed(q).nodes.filter(x => x.repo !== "etcd-io/etcd").every(n => n.status === "unknown"));
});

test("a workspace channel, member, minimum and target retain independent meanings", () => {
  const r = node(before("uv"));
  assert.deepEqual([r.current, r.target], ["1.88", "1.89"]);
  assert(r.facts.some(f => f.kind === "minimum" && f.value === "1.86"));
  assert(r.facts.some(f => f.kind === "inherits_minimum" && f.root === "crates/uv"));
  assert(r.facts.some(f => f.kind === "build_target" && f.value === "x86_64-pc-windows-msvc"));
  assert(r.facts.some(f => f.kind === "ci_selector" && f.profile === "minimum"));
});

test("a contradictory nested pin never becomes a matching root pin", () => {
  const q = before("etcd");
  file(q.inventory[0], "api/go.mod").lines.at(-1)[1] = "toolchain go1.22.7";
  assert.equal(node(q).reason, "conflicting_pins");
  assert.equal(node(q).current, null);
});

test("unknown capability is explicit even with well-formed files", () => {
  const q = before("uv");
  q.inventory[0].adapter = "unrecognized";
  assert.equal(proposed(q).coverage, "unsupported");
  assert.equal(node(q).status, "unsupported");
  assert(node(q).need);
});

test("neither a PR title nor checklist membership can override the actual diff", () => {
  const h = ledger("etcd");
  receipt(h, 85).title = "1.23.2";
  const gofail = checked("etcd", h).find(r => r.number === 85);
  assert.equal(gofail.after, "1.22.8");
  assert.equal(gofail.status, "conflict");
  const k = key("etcd");
  k.body += " extra text";
  assert.throws(() => compare(proposed(before("etcd")), k, h), /changed answer key/);
});

test("the readers and matching policy do not depend on owner or branch spelling", () => {
  for (const name of ["etcd", "uv"]) {
    const original = before(name);
    const renamed = JSON.parse(JSON.stringify(original)
      .replaceAll("etcd-io/", "example/").replaceAll("astral-sh/", "another/")
      .replaceAll("@main", "@trunk").replaceAll('"branch":"main"', '"branch":"trunk"'));
    const result = proposed(renamed);
    const rename = label => label.replace("etcd-io/", "example/").replace("astral-sh/", "another/").replace("@main", "@trunk");
    for (const n of proposed(original).nodes) {
      const changed = result.nodes.find(x => x.label === rename(n.label));
      assert.deepEqual([changed.basis, changed.current, changed.target, changed.status, changed.sources],
        [n.basis, n.current, n.target, n.status, n.sources.map(rename).sort()]);
    }
  }
});

test("the retrospective comparison stays deterministic and an unsupported target is never guessed", () => {
  for (const name of ["etcd", "uv"]) {
    const q = before(name);
    const k = key(name);
    const h = ledger(name);
    const result = compare(proposed(q), k, h);
    k.items.reverse();
    for (const r of h.receipts.reverse()) r.changes.reverse();
    h.supplemental.reverse();
    assert.deepEqual(compare(proposed(q), k, h), result);
    q.policy.requests[0].target = "latest";
    assert.throws(() => proposed(q), /explicit target/);
  }
});
test("changing the indexed PR without changing its source line is rejected", () => {
  const k = key("etcd");
  const h = ledger("etcd");
  k.items[0].number = 10001;
  h.receipts[0].number = 10001;
  assert.throws(() => compare(proposed(before("etcd")), k, h), /checklist PR/);
});
