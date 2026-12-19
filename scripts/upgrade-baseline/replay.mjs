import { readFileSync } from "node:fs";
import { join } from "node:path";
import { proposed } from "./baseline.mjs";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const args = process.argv.slice(2);
const exportSpec = args.at(-1) === "--snapshot";
if (exportSpec) args.pop();
const [mode, input, history] = args;
if (!(mode === "proposed" && args.length === 2 || mode === "retrospective" && args.length === 3)) {
  throw new Error("Usage: replay.mjs proposed INPUT [--snapshot] | retrospective INPUT HELD_OUT_DIRECTORY [--snapshot]");
}

// Finish the prospective result before opening (or even importing) the verifier.
const baseline = proposed(read(input));
let result = baseline;
if (mode === "retrospective") {
  const { compare } = await import("./retrospective.mjs");
  result = compare(baseline, read(join(history, "key.json")), read(join(history, "receipts.json")));
}
const spec = {project: {id: "upgrade-baseline", name: "Toolchain baseline"}, environments: {baseline: result}};
process.stdout.write(JSON.stringify(exportSpec ? spec : result, null, 2) + "\n");
