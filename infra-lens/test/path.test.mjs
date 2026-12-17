import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchTool, getToolDefinitions } from "../src/engine.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const edge = (from, to, props = {}) => ({ from, to, label: from + "-" + to, ...props });
const graph = (ids, edges) => ({ nodes: ids.map(id => ({ id })), edges });
const spec = view => ({ defaultEnv: "prod", environments: { prod: view } });
const path = (snapshot, from, to, opts) => dispatchTool(snapshot, "infra_path", { from, to, ...opts });
const citation = { file: "Makefile", line: 7, kind: "build", excerpt: "app: db" };
const example = spec(graph(["a", "b", "c", "d"], [
  edge("a", "b", { evidence: citation }),
  edge("b", "c", { file: "build.mk:18" }),
  edge("c", "d", { inferred: true, reason: "Directory hint", evidence: citation }),
]));

test("three directed hops preserve quotes, locations and explicit inferences from the saved graph", () => {
  const before = structuredClone(example);
  const result = path(example, "a", "d");
  assert.equal(result.found, true);
  assert.equal(result.view, "prod");
  assert.equal(result.hopCount, 3);
  assert.deepEqual(result.nodes, ["a", "b", "c", "d"]);
  assert.deepEqual(result.edges.map(e => [e.index, e.from, e.to, e.label]), [
    [0, "a", "b", "a-b"], [1, "b", "c", "b-c"], [2, "c", "d", "c-d"],
  ]);
  const [first, second, last] = result.edges;
  assert.deepEqual(first.evidence, citation);
  assert.deepEqual(second.reference, { file: "build.mk", line: 18, kind: "declaration" });
  assert.equal(second.inferred, true);
  assert.ok(second.reason);
  assert.equal(second.evidence, undefined);
  assert.equal(last.inferred, true);
  assert.equal(last.reason, "Directory hint");
  assert.equal(last.evidence, undefined);
  assert.deepEqual(result.alternatives, []);
  assert.deepEqual(example, before);
  assert.equal(path(example, "d", "a").reason, "disconnected");
});

test("equal shortest routes follow spec order through a shared tail, with no cycles or longer detours", () => {
  const view = graph(["s", "a", "b", "c", "d", "e"], [
    edge("s", "b"), edge("s", "a"), edge("a", "c"), edge("b", "c"),
    edge("c", "d"), edge("c", "s"), edge("s", "s"), edge("c", "e"), edge("e", "d"),
  ]);
  const result = path(spec(view), "s", "d");
  assert.deepEqual(result.nodes, ["s", "b", "c", "d"]);
  assert.deepEqual(result.alternatives.map(r => r.nodes), [["s", "a", "c", "d"]]);
  assert.deepEqual(result.alternatives[0].edges.map(e => e.index), [1, 2, 4]);
  assert.ok(result.alternatives[0].edges.every(e => e.inferred && e.reason));
  assert.equal(result.alternativesTruncated, false);
  assert.deepEqual(path(spec(view), "s", "d"), result);
});

test("parallel edges remain distinguishable even when both have the same label", () => {
  const result = path(spec(graph(["a", "b"], [edge("a", "b"), edge("a", "b", { evidence: citation })])), "a", "b");
  assert.equal(result.edges[0].index, 0);
  assert.equal(result.edges[0].inferred, true);
  assert.equal(result.alternatives[0].edges[0].index, 1);
  assert.deepEqual(result.alternatives[0].edges[0].evidence, citation);
});

test("distinct routes take priority over parallel references, then spare slots keep the other evidence", () => {
  const edges = [
    ...Array.from({ length: 4 }, (_, i) => edge("s", "a", { file: "Makefile:" + (i + 1) })),
    edge("s", "b"), edge("a", "join"), edge("b", "join"), edge("join", "t"),
  ];
  const snapshot = spec(graph(["s", "a", "b", "join", "t"], edges));
  const answer = path(snapshot, "s", "t");
  const routes = [answer, ...answer.alternatives];
  assert.deepEqual(routes.map(r => r.edges.map(e => e.index)), [
    [0, 5, 7], [4, 6, 7], [1, 5, 7], [2, 5, 7], [3, 5, 7],
  ]);
  assert.deepEqual(routes.map(r => r.edges[0].reference?.line), [1, undefined, 2, 3, 4]);
  assert.equal(answer.alternativesTruncated, false);
  edges.push(edge("a", "join"));
  const capped = path(snapshot, "s", "t");
  assert.equal(capped.alternativesTruncated, true);
  assert.deepEqual(capped.alternatives[0].nodes, ["s", "b", "join", "t"]);
  assert.equal(capped.alternatives.length, 4);
});

test("parallel declarations across many layers cannot hide a different shortest route", { timeout: 5000 }, () => {
  const tail = Array.from({ length: 10 }, (_, i) => "n" + i);
  const edges = [edge("s", "a"), edge("s", "b")];
  for (let i = 0; i < tail.length; i++) {
    for (let j = 0; j < 100; j++) edges.push(edge(i ? tail[i - 1] : "a", tail[i]));
  }
  edges.push(edge("b", tail[0]));
  const answer = path(spec(graph(["s", "a", "b", ...tail], edges)), "s", tail.at(-1));
  assert.deepEqual(answer.nodes, ["s", "a", ...tail]);
  assert.deepEqual(answer.alternatives[0].nodes, ["s", "b", ...tail]);
  assert.equal(answer.alternatives.length, 4);
  assert.equal(answer.alternativesTruncated, true);
});

test("disconnection reports the final reachable layer, including a cycle at the hop boundary", () => {
  const snapshot = spec(graph(["a", "b", "c", "d"], [edge("a", "c"), edge("a", "b"), edge("b", "a")]));
  const answer = path(snapshot, "a", "d", { maxHops: 1 });
  assert.equal(answer.found, false);
  assert.equal(answer.reason, "disconnected");
  assert.deepEqual(answer.frontier, ["c", "b"]);
  assert.equal(answer.lastReachable, "b");
  assert.deepEqual(path(snapshot, "d", "a").frontier, ["d"]);
});

test("a bounded search distinguishes an unseen next hop from a disconnected destination", () => {
  const answer = path(example, "a", "d", { maxHops: 2 });
  assert.equal(answer.found, false);
  assert.equal(answer.reason, "hop-limit");
  assert.deepEqual(answer.frontier, ["c"]);
  assert.equal(path(example, "a", "d", { maxHops: 3 }).found, true);
  assert.equal(path(example, "a", "b", { maxHops: 0 }).reason, "hop-limit");
  const self = path(example, "b", "b", { maxHops: 0 });
  assert.deepEqual(self.nodes, ["b"]);
  assert.deepEqual(self.edges, []);
  assert.equal(self.hopCount, 0);
  assert.equal(path(example, "missing", "missing").reason, "unknown-node");
});

test("environment and child view boundaries cannot be crossed or guessed", () => {
  const snapshot = {
    ...example,
    views: { child: graph(["b", "x"], [edge("b", "x")]), other: graph(["y"], []) },
  };
  const cross = path(snapshot, "x", "y");
  assert.equal(cross.reason, "different-views");
  assert.deepEqual(cross.fromViews, ["child"]);
  assert.deepEqual(cross.toViews, ["other"]);
  assert.equal(path(snapshot, "a", "x").reason, "different-views");
  assert.equal(path(snapshot, "b", "x").reason, "outside-view");
  assert.equal(path(snapshot, "b", "x", { env: "prod", view: "child" }).found, true);
  assert.equal(path(snapshot, "a", "d", { env: "missing" }).reason, "unknown-view");
  assert.equal(path(snapshot, "a", "d", { view: "constructor" }).reason, "unknown-view");
  assert.equal(path(snapshot, "b", "unknown").reason, "unknown-node");
});

test("missing or inconsistent topology never creates a phantom hop or a definitive negative", () => {
  for (const broken of [
    { nodes: [{ id: "a" }, { id: "b" }] },
    graph(["a", "a", "b"], [edge("a", "b")]),
    graph(["a", "b"], [edge("a", "missing"), edge("missing", "b")]),
    graph(["a", "b"], [null]),
  ]) {
    const answer = path(spec(broken), "a", "b");
    assert.equal(answer.found, false);
    assert.equal(answer.reason, "incomplete-view");
  }
});

test("the default limit is 12 and the longest accepted request is 64 hops", () => {
  const ids = Array.from({ length: 66 }, (_, i) => String(i));
  const chain = spec(graph(ids, ids.slice(1).map((id, i) => edge(ids[i], id))));
  assert.equal(path(chain, "0", "12").hopCount, 12);
  assert.equal(path(chain, "0", "13").reason, "hop-limit");
  assert.equal(path(chain, "0", "64", { maxHops: 64 }).hopCount, 64);
  assert.equal(path(chain, "0", "65", { maxHops: 64 }).reason, "hop-limit");
});

test("bad arguments are errors, including limits that could silently remove bounds", () => {
  for (const maxHops of [-1, 1.5, 65, Infinity, null, false, "2"]) {
    assert.throws(() => path(example, "a", "b", { maxHops }), /maxHops/);
  }
  for (const bad of ["", "   ", undefined, 4, true]) {
    assert.throws(() => path(example, bad, "b"), /from/);
    assert.throws(() => path(example, "a", bad), /to/);
  }
  assert.throws(() => path(example, "a", "d", { env: "" }), /env/);
  assert.throws(() => path(example, "a", "d", { view: true }), /view/);
  assert.throws(() => path(example, "a", "d", { hops: 1 }), /hops/);
});

test("dense layers cap alternatives without expanding the product of all choices", { timeout: 5000 }, () => {
  const ids = ["s", "t"], edges = [];
  let layer = ["s"];
  for (let i = 1; i <= 10; i++) {
    const next = Array.from({ length: 60 }, (_, j) => i + "-" + j);
    ids.push(...next);
    for (const from of layer) for (const to of next) edges.push(edge(from, to));
    layer = next;
  }
  for (const id of layer) edges.push(edge(id, "t"));
  const snapshot = spec(graph(ids, edges));
  const cut = path(snapshot, "s", "t", { maxHops: 2 });
  assert.equal(cut.reason, "hop-limit");
  assert.equal(cut.frontierSize, 60);
  assert.ok(cut.frontier.length < 60);
  const result = path(snapshot, "s", "t");
  assert.equal(result.hopCount, 11);
  assert.equal(result.alternativesTruncated, true);
  assert.equal(result.alternatives.length, 4);
});

test("large searches report node and edge limits instead of negative answers", () => {
  const ids = Array.from({ length: 10001 }, (_, i) => "n" + i);
  const wide = graph([...ids, "t"], ids.slice(1).map(id => edge("n0", id)));
  assert.equal(path(spec(wide), "n0", "t").reason, "node-limit");
  const dense = graph(["a", "b"], Array(100001).fill(edge("b", "a")));
  assert.equal(path(spec(dense), "a", "b").reason, "edge-limit");
});

test("CLI, MCP stdio and materialized tools expose the same offline query", t => {
  const dir = mkdtempSync(join(tmpdir(), "infra-path-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "snapshot.json");
  const snapshot = { ...example, project: { name: "demo" } };
  writeFileSync(file, JSON.stringify(snapshot));
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd: dir });
  const name = "infra_path", args = { from: "a", to: "d", maxHops: 3 };
  const definition = getToolDefinitions(snapshot).find(t => t.name === name);
  assert.deepEqual(definition.inputSchema.required, ["from", "to"]);
  assert.equal(definition.inputSchema.properties.maxHops.default, 12);
  assert.deepEqual(JSON.parse(run("tools")).find(t => t.name === name), definition);
  const expected = path(snapshot, "a", "d", { maxHops: 3 });
  for (const flags of [["--from", "a", "--to", "d", "--max-hops", "3"], ["--input-json", JSON.stringify(args)]]) {
    assert.deepEqual(JSON.parse(run("path", "--spec", file, ...flags)), expected);
  }
  const cut = JSON.parse(run("path", "--spec", file, "--from", "a", "--to", "d", "--maxHops", "1"));
  assert.equal(cut.reason, "hop-limit");
  const invalid = spawnSync(process.execPath, [cli, "path", "--spec", file, "--from", "a", "--to", "d",
    "--max-hops", "oops"], { encoding: "utf8" });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /maxHops/);

  const input = [
    { method: "tools/list" },
    { method: "tools/call", params: { name, arguments: args } },
    { method: "tools/call", params: { name, arguments: { from: "a" } } },
  ].map((request, id) => JSON.stringify({ jsonrpc: "2.0", id, ...request })).join("\n") + "\n";
  const output = execFileSync(process.execPath, [cli, "mcp", "--spec", file], {
    cwd: dir, input, encoding: "utf8", env: { ...process.env, PATH: "" },
  });
  const [list, call, bad] = output.trim().split("\n").map(line => JSON.parse(line).result);
  assert.deepEqual(list.tools.find(t => t.name === name), definition);
  assert.deepEqual(JSON.parse(call.content[0].text), expected);
  assert.ok(bad.isError);

  const out = join(dir, "vfs");
  run("materialize", "--spec", file, "--out", out);
  const tool = JSON.parse(readFileSync(join(out, "index.json"), "utf8")).tools.find(t => t.name === name);
  assert.deepEqual(tool.inputSchema, definition.inputSchema);
  for (const f of [tool.sh, tool.ps1]) assert.match(readFileSync(join(out, f), "utf8"), / path --spec /);
  if (process.platform !== "win32") {
    const result = execFileSync("bash", [join(out, tool.sh), "--input-json", JSON.stringify(args)], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(result), expected);
  }
});
