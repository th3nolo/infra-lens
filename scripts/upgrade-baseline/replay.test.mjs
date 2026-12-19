import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const dir = fileURLToPath(new URL(".", import.meta.url));
const cli = join(dir, "replay.mjs");
const lens = join(dir, "../../infra-lens/bin/infra-lens.mjs");
const run = (args, input) => execFileSync(process.execPath, args, { input, encoding: "utf8", maxBuffer: 4 << 20 });
const proposed = name => [cli, "proposed", join(dir, "proposed", name + ".json")];
const retrospective = name => [cli, "retrospective", proposed(name)[2], join(dir, "held-out", name)];
const temp = t => {
  const folder = mkdtempSync(join(tmpdir(), "infra-lens-baseline-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

test("the frozen inputs retain their original bytes", () => {
  const entries = readFileSync(join(dir, "SHA256SUMS"), "utf8").trim().split("\n");
  assert.equal(entries.length, 7);
  for (const line of entries) {
    const [hash, path] = line.split("  ");
    assert.equal(createHash("sha256").update(readFileSync(join(dir, path))).digest("hex"), hash, path);
  }
});

test("the proposed CLI runs without access to any answer key, receipts or Git cache", t => {
  const folder = temp(t);
  for (const name of ["replay.mjs", "baseline.mjs", "adapters.mjs"]) {
    copyFileSync(join(dir, name), join(folder, name));
  }
  for (const name of ["etcd", "uv"]) {
    const data = join(folder, "input.json");
    copyFileSync(proposed(name)[2], data);
    const baseline = run([join(folder, "replay.mjs"), "proposed", data]);
    assert.equal(baseline, run(proposed(name)));
    const observed = JSON.parse(run(retrospective(name)));
    assert.equal(JSON.stringify(observed.baseline, null, 2) + "\n", baseline);
    for (const receipt of observed.comparisons) {
      for (const value of [receipt.head, receipt.merge, receipt.url]) assert.ok(!baseline.includes(value));
    }
    const unused = spawnSync(process.execPath, [...proposed(name), retrospective(name)[3]]);
    assert.notEqual(unused.status, 0);
    assert.equal(unused.stdout.length, 0);
  }
});

for (const name of ["etcd", "uv"]) {
  for (const args of [proposed(name), retrospective(name)]) {
    test(name + " " + args[1] + " is byte stable through replay and the actual read-only MCP resource", t => {
      const json = run(args);
      assert.equal(run(args), json);
      const spec = join(temp(t), "snapshot.json");
      writeFileSync(spec, run([...args, "--snapshot"]));
      const uri = "infra://upgrade-baseline/topology-baseline.json";
      const request = JSON.stringify({jsonrpc: "2.0", id: 41, method: "resources/read", params: {uri}});
      const rpc = JSON.parse(run([lens, "mcp", "--read-only", "--spec", spec], request + "\n"));
      assert.equal(rpc.id, 41);
      assert.equal(rpc.result.contents[0].uri, uri);
      assert.equal(rpc.result.contents[0].text, json);
    });
  }
}

test("the complete checklist is held out, with six matches and three explicit omissions", () => {
  const result = JSON.parse(run(retrospective("etcd")));
  assert.equal(result.comparisons.length, 9);
  assert.equal(result.summary.matched, 6);
  assert.equal(result.summary.conflicts, 1);
  assert.deepEqual(result.comparisons.filter(x => !x.inferred).map(x => x.number).sort((a,b) => a-b), [85, 137, 18743]);
  const byNumber = number => result.comparisons.find(x => x.number === number);
  const main = byNumber(18666);
  assert.equal(main.cut, "2c971109267d9d29ef7cb901148931bdbd55762a");
  assert.equal(main.merge, "4e9ed2cff3e411f32c4e185ae900fe08c7fb09f7");
  assert.equal(main.changes.length, 14);
  assert.equal(main.after, "1.23.2");
  assert.equal(byNumber(18669).branch, "release-3.5");
  assert.equal(byNumber(18670).branch, "release-3.4");
  assert.equal(byNumber(836).branch, "main");
  assert.equal(byNumber(837).branch, "release-1.3");
  assert.equal(byNumber(228).cut, "d07c2730f95d4525ea2ef7ea312da928e431cf06");
  assert.equal(byNumber(228).base, "01b0aa766049f945219e6d32af32ca9c5f07d6a5");
  assert.equal(byNumber(18743).type, "changelog");
  assert.equal(byNumber(18743).after, null);
  assert.equal(byNumber(18743).changes.length, 2);
  assert.equal(byNumber(137).after, "1.23.2");
  assert.equal(byNumber(85).branch, "master");
  assert.equal(byNumber(85).after, "1.22.8");
  assert.deepEqual(byNumber(85).conflicts, ["branch_mismatch", "target_mismatch"]);
  assert.ok(result.comparisons.every(x => x.downstreamRelease === null));
  assert.deepEqual(result.edges, []);
});

test("the independent workspace changes channel, preserves its minimum, and limits the comparison to one changed file", () => {
  const result = JSON.parse(run(retrospective("uv")));
  assert.equal(result.kind, "calibration");
  const [item] = result.comparisons;
  assert.equal(item.number, 15157);
  assert.equal(item.cut, "8968d783de58b0c475f65433f8d8668243811210");
  assert.equal(item.base, "8f71d239f81647df0d499b6ba78ed86741c4bfc7");
  assert.equal(item.merge, "57df0146e2850cc1746160357d448cf29e4829f9");
  assert.equal(item.before, "1.88");
  assert.equal(item.after, "1.89");
  assert.equal(item.changes.length, 1);
  assert.equal(item.changedFiles, 37);
  assert.equal(item.unchanged[0].path, "Cargo.toml");
  assert.equal(item.unchanged[0].lines[0][1], 'rust-version = "1.86"');
  assert.equal(item.status, "matched");
});

test("the real unsupported control has a pin, an explicit reason and no positive claim", () => {
  const file = join(dir, "controls/vscode.json");
  const q = JSON.parse(readFileSync(file, "utf8"));
  const [s] = q.inventory;
  const [f] = s.files;
  const text = f.lines[0][1] + "\n";
  assert.equal(createHash("sha1").update("blob " + Buffer.byteLength(text) + "\0" + text).digest("hex"), f.blob);
  const golden = JSON.parse(readFileSync(join(dir, "../golden-regression/golden-32-v2.json")));
  assert.equal(golden.repositories.find(r => r.repo === s.repo).revision, s.commit);
  const out = JSON.parse(run([cli, "proposed", file]));
  assert.equal(out.coverage, "unsupported");
  assert.equal(out.nodes[0].reason, "unsupported_adapter");
  assert.equal(out.nodes[0].current, null);
  assert(out.nodes[0].need);
  assert.deepEqual(out.edges, []);
});

test("the upgrade coverage matrix names every frozen repository and revision exactly once", () => {
  const corpus = JSON.parse(readFileSync(join(dir, "../golden-regression/golden-32-v2.json")));
  const text = readFileSync(join(dir, "coverage.md"), "utf8");
  const rows = text.split("\n").filter(s => s.startsWith("| ") && s.includes(" | ") && /[a-f0-9]{9}/.test(s));
  assert.equal(rows.length, 32);
  assert.deepEqual(rows.map(s => s.split(" | ").slice(0, 2).join(" | ")).sort(),
    corpus.repositories.map(r => "| " + r.repo + " | " + r.revision.slice(0,9)).sort());
});
