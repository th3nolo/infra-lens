import test from "node:test";
import assert from "node:assert/strict";
import { askSnapshot } from "../../infra-lens/src/ask.mjs";
import { generate, readWitnesses, verifyCase } from "./generate.mjs";

const source = "etcd-io/etcd";
const witnesses = ["raft", "bbolt"].map((name, index) => ({
  from: source, to: `etcd-io/${name}`, module: `go.etcd.io/${name}`, version: "v1.0.0",
  evidence: [{ repo: source, file: "server/go.mod", line: index + 28, text: `go.etcd.io/${name} v1.0.0` }],
}));

test("question grammar, labels and evidence are all necessary", () => {
  const { cases } = generate(witnesses);
  assert.equal(cases.length, 16);
  assert.equal(new Set(cases.map(row => row.question)).size, 16);
  const good = cases.find(row => row.intent.kind === "path" && row.expected.outcome === "found");
  for (const change of [
    row => { [row.intent.first, row.intent.second] = [row.intent.second, row.intent.first]; },
    row => { row.expected.edges[0].evidence[0].line++; },
    row => { row.expected.edges[0].version = "v99.0.0"; },
    row => { row.expected.outcome = "not-observed-in-curated-snapshot"; },
    row => { row.question += " during runtime"; },
    row => { row.split = "holdout"; },
  ]) {
    const altered = structuredClone(good);
    change(altered);
    assert.equal(verifyCase(witnesses, altered), false);
  }
  const ambiguous = cases.find(row => row.intent.kind === "ambiguous");
  assert.equal(verifyCase(witnesses.slice(0, 1), ambiguous), false);
});

function checkCandidate(rows) {
  const { cases } = generate(rows);
  const edges = rows.map(row => ({ from: row.from, to: row.to, evidence: row.evidence[0] }));
  const nodes = [...new Set(rows.flatMap(row => [row.from, row.to]))].map(id => ({ id }));
  const spec = { defaultEnv: "curated", environments: { curated: { nodes, edges } } };
  for (const row of cases) {
    const actual = askSnapshot(spec, { question: row.question });
    if (row.intent.kind === "ambiguous") {
      assert.equal(actual.answered, false, row.question);
      continue;
    }
    assert.equal(actual.answered, true, row.question);
    const observed = row.intent.kind === "path" ? actual.rows.flatMap(path => path.edges)
      : actual.rows.map(neighbor => neighbor.edge);
    assert.deepEqual(observed.map(({ from, to }) => [from, to]).sort(),
      row.expected.edges.map(({ from, to }) => [from, to]).sort(), row.question);
  }
}
test("curated cases exercise directional and abstention behavior through infra_ask", () => checkCandidate(witnesses));
test("real source witness replay", { skip: !process.env.INFRA_ASK_EXAMPLE_CLONES }, () => {
  checkCandidate(readWitnesses(process.env.INFRA_ASK_EXAMPLE_CLONES));
});
