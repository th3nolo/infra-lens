import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { checkOllamaSource, classifyCandidate, standalonePin, target } from "./ollama-witness.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/golden-regression/check-ollama.mjs INPUT_DIRECTORY");
const root = resolve(process.argv[2]);
const witness = checkOllamaSource(join(root, "ollama"), join(root, "llama-cpp"));
assert.equal(witness.configuredSource, "unknown");
assert.equal(witness.runtime, "not evaluated");
assert.deepEqual(witness.localOverrides, ["OLLAMA_LLAMA_CPP_SOURCE", "FETCHCONTENT_SOURCE_DIR_LLAMA_CPP"]);
assert.deepEqual(classifyCandidate(witness, target.revision, "absent"),
  { status: "matches-declared-default", runtime: "not evaluated" });
assert.equal(classifyCandidate(witness, standalonePin, "absent").status, "different-revision");
for (const state of ["unknown", "active", "ambiguous"]) {
  assert.equal(classifyCandidate(witness, target.revision, state).status, "unknown");
}
assert.equal(classifyCandidate(witness, target.revision).status, "unknown");
console.log(JSON.stringify(witness));
console.log("Ollama: exact declared default; standalone pin rejected; unobserved override never establishes configured/runtime dependency.");
