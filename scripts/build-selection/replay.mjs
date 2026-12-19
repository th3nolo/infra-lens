import { readFileSync } from "node:fs";
import { evaluate } from "./selection.mjs";

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--stdin") {
  console.log(JSON.stringify(evaluate(JSON.parse(readFileSync(0, "utf8")))));
} else {
  if (args.length && (args.length !== 3 || args[0] !== "--verify")) {
    throw Error("Usage: node scripts/build-selection/replay.mjs [--verify LINUX_GIT_ROOT OSS_GIT_ROOT | --stdin]");
  }
  const { examples, verifyWitnesses } = await import("./fixtures.mjs");
  const verification = args.length ? { kind: "verified-blobs", ...verifyWitnesses(args[1], args[2]) }
    : { kind: "recorded-excerpts" };
  const results = Object.fromEntries(Object.entries(examples()).map(([name, value]) => [name, evaluate(value)]));
  console.log(JSON.stringify({ schemaVersion: 1, verification, results }));
}
