import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { askSnapshot, dispatchTool, getToolDefinitions, snapshotError } from "../src/engine.mjs";

const cli = fileURLToPath(new URL("../bin/infra-lens.mjs", import.meta.url));
const view = {
  nodes: [{ id: "api", owner: "Platform", ownerSource: "CODEOWNERS" }, { id: "db" }, { id: "client" }],
  edges: [
    { from: "api", to: "db", evidence: { file: "src/api.ts", line: 11, excerpt: "db.query" } },
    { from: "db", to: "api", inferred: true, reason: "config hint" },
    { from: "client", to: "api", inferred: true, reason: "no source quote" },
  ],
};
const spec = { project: { name: "Ask fixture" }, readOnly: true, defaultEnv: "prod",
  environments: { prod: view, staging: { nodes: [{ id: "db", owner: "Staging" }], edges: [] } },
  findings: [{ id: "F1", sev: "high", nodeIds: ["db"] }],
};
const yes = [
  ["Shortest path from client to db", "infra_path"],
  ["¿Quién es dueño de api?", "infra_blast_radius"],
  ["Severity of finding F1?", "infra_why_finding"],
  ["Qué depende directamente de api", "infra_blast_radius"],
  ["What does api directly depend on?", "infra_blast_radius"],
];
const no = ["What is p99 latency of api?", "Who owns db?", "Who owns API?", "Severity of finding F2?", "Does api appear anywhere and who owns it?"];
test("five fixed questions return narrow results and five decline with machine-readable reasons", () => {
  for (const [question, tool] of yes) {
    const answer = askSnapshot(spec, { question });
    assert.equal(answer.answered, true, question);
    assert.equal(answer.plan.tool, tool);
    assert.ok(answer.citations.length);
    for (const c of answer.citations) {
      if (c.nodeId !== undefined) assert.ok(view.nodes.some(n => n.id === c.nodeId), question);
      if (c.edgeIndex !== undefined) assert.deepEqual([c.from, c.to], [view.edges[c.edgeIndex].from, view.edges[c.edgeIndex].to]);
      if (c.edge !== undefined) assert.ok(view.edges.some(e => e.from === c.edge.from && e.to === c.edge.to));
      if (c.findingId !== undefined) assert.ok(spec.findings.some(f => f.id === c.findingId));
    }
  }
  for (const question of no) {
    const answer = askSnapshot(spec, { question });
    assert.equal(answer.answered, false, question);
    assert.equal(typeof answer.code, "string");
    assert.equal(answer.rows, undefined);
  }
  assert.equal(askSnapshot(spec, { question: "Who owns db?", env: "staging" }).rows[0].owner, "Staging");
  assert.equal(askSnapshot(spec, { question: "Who owns api?", env: "toString" }).answered, false);
  assert.throws(() => askSnapshot(spec, { question: "Who owns api?", repoPath: "/" }));
});
test("decline reasons distinguish unsupported questions, missing facts, and search limits", () => {
  const sourceSpec = (status, to = "client") => ({
    ...spec, defaultEnv: "source", environments: { source: view },
    sourceQuery: { kind: "go-direct-call-snapshot", to, sourceScopes: status ? [{ id: "db", status }] : [] },
  });
  const longPath = {
    ...spec, environments: { prod: {
      nodes: Array.from({ length: 14 }, (_, i) => ({ id: "n" + i })),
      edges: Array.from({ length: 13 }, (_, i) => ({ from: "n" + i, to: "n" + (i + 1) })),
    } },
  };
  const cases = [
    [spec, { question: "What is p99 latency of api?" }, "unsupported-question", /supported fixed template/],
    [spec, { question: "Who owns api?", env: "toString" }, "unknown-snapshot-view", /requested view/],
    [spec, { question: "Who owns absent?" }, "unknown-node", /node is not in this snapshot/],
    [spec, { question: "Who owns client?" }, "owner-not-recorded", /owner was not recorded/],
    [spec, { question: "Severity of finding F2?" }, "finding-not-unique-or-unavailable", /No unique finding/],
    [{ ...spec, findings: [{ ...spec.findings[0], sev: null }] },
      { question: "Severity of finding F1?" }, "severity-not-recorded", /severity was not recorded/],
    [{ ...spec, environments: { prod: null } },
      { question: "Who owns client?" }, "incomplete-or-oversized-view", /incomplete or exceeds/],
    [sourceSpec(), { question: "What directly depends on client?" }, "no-eligible-neighbor-evidence", /direct-neighbor evidence/],
    [spec, { question: "Path from db to api", env: "staging" }, "outside-view", /not both in the requested view/],
    [{ ...spec, environments: { ...spec.environments, staging: { nodes: [{ id: "beta" }], edges: [] } } },
      { question: "Path from api to beta" }, "different-views", /do not share a view/],
    [longPath, { question: "Path from n0 to n13" }, "hop-limit", /hop limit/],
    [sourceSpec(null, "api"), { question: "Path from db to client" }, "outside-queried-direction", /outside the direction/],
    [sourceSpec(), { question: "Path from db to client" }, "unknown-no-evaluated-edge", /No eligible source edge/],
    [sourceSpec("unknown-target-parse-incomplete"), { question: "Path from db to client" },
      "unknown-target-parse-incomplete", /target source/],
    [sourceSpec("unknown-source-parse-incomplete"), { question: "Path from db to client" },
      "unknown-source-parse-incomplete", /caller source/],
    [sourceSpec("unknown-missing-or-ambiguous-function"), { question: "Path from db to client" },
      "unknown-missing-or-ambiguous-function", /unique target function/],
  ];
  const reasons = new Set();
  for (const [fixture, args, code, expected] of cases) {
    const result = askSnapshot(fixture, args);
    assert.equal(result.answered, false, code);
    assert.equal(result.code, code);
    assert.match(result.reason, expected, code);
    assert.equal(Object.hasOwn(result, "available"), code === "unsupported-question", code);
    assert.equal(reasons.has(result.reason), false, code);
    reasons.add(result.reason);
  }
});
test("incoming and outgoing retain opposite witnesses and inference in a cycle", () => {
  const incoming = askSnapshot(spec, { question: "What directly depends on api?" });
  const outgoing = askSnapshot(spec, { question: "¿De qué depende directamente api?" });
  assert.deepEqual(incoming.rows.map(r => [r.id, r.edge.from, r.edge.to, r.inferred]), [
    ["db", "db", "api", true], ["client", "client", "api", true],
  ]);
  assert.deepEqual(outgoing.rows.map(r => [r.id, r.edge.from, r.edge.to, r.inferred]), [["db", "api", "db", false]]);
  assert.equal(outgoing.rows[0].evidence.line, 11);
  assert.deepEqual(askSnapshot(spec, { question: "Path from client to db" }).rows[0].nodes, ["client", "api", "db"]);
  const reverse = askSnapshot(spec, { question: "Ruta de db a client" });
  assert.equal(reverse.outcome, "no-path-observed");
  assert.deepEqual(reverse.rows, []);
  assert.equal(askSnapshot(spec, { question: "Path from api to absent" }).answered, false);
  assert.equal(askSnapshot(spec, { question: "What falls if db goes down?" }).answered, false);
  assert.equal(askSnapshot(spec, { question: "What depends on api?" }).answered, false);
  assert.equal(askSnapshot(spec, { question: "¿Qué depende directa o indirectamente de api?" }).answered, false);
  assert.equal(askSnapshot(spec, { question: "What calls the api?" }).answered, false);
  const scoped = { ...spec, defaultEnv: "source", environments: { source: view },
    sourceQuery: { kind: "go-direct-call-snapshot", to: "api", sourceScopes: [] } };
  assert.equal(askSnapshot(scoped, { question: "Path from db to client" }).answered, false);
  const saved = askSnapshot(scoped, { question: "path from client to api" });
  assert.equal(saved.rows[0].sourceScope.runtimeVerified, false);
  assert.equal(saved.runtimeVerified, false);
  const invalid = { ...spec, environments: { prod: { ...view, edges: [...view.edges, { from: "db", to: "typo" }] } } };
  assert.equal(askSnapshot(invalid, { question: "Path from db to client" }).answered, false);
});
test("default discovery and dispatch remain off; opted-in stdio, CLI and wrapper agree", t => {
  const names = flags => getToolDefinitions(spec, flags).map(n => n.name);
  assert.ok(!names({ readOnly: true }).includes("infra_ask"));
  assert.ok(names({ readOnly: true, experimentalAsk: true }).includes("infra_ask"));
  const args = { question: "Who owns api?" };
  assert.deepEqual(dispatchTool(spec, "infra_ask", args), snapshotError);
  const expected = dispatchTool(spec, "infra_ask", args, { experimentalAsk: true });
  const work = mkdtempSync(join(tmpdir(), "infra-ask-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const file = join(work, "spec.json");
  writeFileSync(file, JSON.stringify(spec));
  function run(args, input = "") {
    const r = spawnSync(process.execPath, [cli, ...args, "--spec", file], { input, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  const requests = [{ id: 1, method: "tools/list" }, { id: 2, method: "tools/call", params: { name: "infra_ask", arguments: args } }]
    .map(r => JSON.stringify({ jsonrpc: "2.0", ...r })).join("\n") + "\n";
  const [defaultList, denied] = run(["mcp"], requests).trim().split("\n").map(line => JSON.parse(line).result);
  assert.ok(!defaultList.tools.some(t => t.name === "infra_ask"));
  assert.equal(denied.isError, true);
  const [activeList, call] = run(["mcp", "--experimental-ask"], requests).trim().split("\n").map(line => JSON.parse(line).result);
  assert.ok(activeList.tools.some(t => t.name === "infra_ask"));
  assert.deepEqual(JSON.parse(call.content[0].text), expected);
  assert.deepEqual(JSON.parse(run(["ask", "--question", args.question])), expected);
  const missingOwner = { question: "Who owns client?" };
  const declined = dispatchTool(spec, "infra_ask", missingOwner, { experimentalAsk: true });
  assert.equal(declined.code, "owner-not-recorded");
  assert.match(declined.reason, /owner was not recorded/);
  assert.deepEqual(JSON.parse(run(["ask", "--question", missingOwner.question])), declined);
  const declineRequest = JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call",
    params: { name: "infra_ask", arguments: missingOwner } }) + "\n";
  const declineCall = JSON.parse(run(["mcp", "--experimental-ask"], declineRequest)).result;
  assert.deepEqual(JSON.parse(declineCall.content[0].text), declined);
  const out = join(work, "export");
  run(["materialize", "--experimental-ask", "--out", out]);
  const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
  const tool = index.tools.find(t => t.name === "infra_ask");
  assert.ok(tool);
  assert.ok(readFileSync(join(out, tool.sh), "utf8").includes(" ask "));
  assert.ok(readFileSync(join(out, tool.ps1), "utf8").includes(" ask "));
  if (process.platform !== "win32") {
    const wrapper = resolve(out, tool.sh);
    const r = spawnSync("sh", [wrapper, "--input-json", JSON.stringify(args)], { cwd: dirname(wrapper), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), expected);
  }
});

test("repository aliases never expand generic views or ambiguous organization names", () => {
  const nodes = [
    { id: "api", owner: "Platform", repo: "team/api", label: "team/api" },
    { id: "db", owner: "Data", repo: "team/db" },
  ];
  const graph = { nodes, edges: [] };
  const base = { project: { id: "organization-dependencies" }, org: { repos: [{ id: "team/api" }] },
    environments: { organization: graph, prod: graph } };
  const askOwner = (snapshot, id, env = "organization") => askSnapshot(snapshot, { question: "Who owns " + id, env });
  assert.equal(askOwner(base, "team/api").rows[0].owner, "Platform");
  assert.equal(askOwner(base, "team/db").code, "unknown-node");
  assert.equal(askOwner(base, "team/api", "prod").code, "unknown-node");
  assert.equal(askOwner({ ...base, project: { id: "other" } }, "team/api").code, "unknown-node");
  const withNode = node => ({ ...base, environments: { organization: { ...graph, nodes: [...nodes, node] } } });
  const duplicate = withNode({ id: "second", repo: "team/api", owner: "Other" });
  assert.equal(askOwner(duplicate, "team/api").code, "unknown-node");
  assert.equal(askOwner(duplicate, "api").rows[0].owner, "Platform");
  const exactId = withNode({ id: "team/api", owner: "Exact" });
  assert.equal(askOwner(exactId, "team/api").rows[0].owner, "Exact");
});
