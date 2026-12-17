import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readReviewedBlob } from "./git-fixtures.mjs";
import { git, verifyRepo } from "./sources.mjs";

export const source = Object.freeze({
  repo: "ollama/ollama", revision: "24ed293117bcd7f38404b8ad4d9db3fdc35febe2",
  blobs: Object.freeze({
    "LLAMA_CPP_VERSION": "c31ac6c2708b4f889b2c09b2ae16bc0bff8ec774",
    "llama/server/CMakeLists.txt": "d95885e6f49c24d28703682305cbaac24a6354f1",
  }),
});
export const target = Object.freeze({
  repo: "ggml-org/llama.cpp", version: "b13269", revision: "467be7e230bcba3ba9464fd6b3e594b3c6ed1beb",
  tree: "ccb408e1aeedeadcd08432106dfddcfc6809a6ba",
});
const baseline = JSON.parse(readFileSync(
  new URL("../../docs/benchmarks/real-repository-baseline.json", import.meta.url), "utf8"
));
const historicalPin = repo => baseline.targets.find(row => row.repository === repo)?.revision;
export const standalonePin = "0c93da0d76cbbb62489684e048407cfeff73bd31";

export function checkOllamaSource(sourceRoot, targetRoot) {
  assert.equal(historicalPin(source.repo), source.revision);
  assert.equal(historicalPin(target.repo), standalonePin);
  assert.equal(git(sourceRoot, "rev-parse", source.revision + "^{commit}").toString().trim(), source.revision);
  const version = readReviewedBlob(sourceRoot, source.revision, "LLAMA_CPP_VERSION", source.blobs.LLAMA_CPP_VERSION);
  assert.equal(version.toString("utf8").trim(), target.version);
  const file = "llama/server/CMakeLists.txt";
  const lines = readReviewedBlob(sourceRoot, source.revision, file, source.blobs[file]).toString("utf8").split("\n");
  const checks = {
    112: 'file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../../LLAMA_CPP_VERSION" LLAMA_CPP_GIT_TAG)',
    113: 'string(STRIP "${LLAMA_CPP_GIT_TAG}" LLAMA_CPP_GIT_TAG)',
    116: 'if(DEFINED ENV{OLLAMA_LLAMA_CPP_SOURCE})',
    118: 'set(FETCHCONTENT_SOURCE_DIR_LLAMA_CPP "${_src}" CACHE PATH "" FORCE)',
    140: 'if(DEFINED FETCHCONTENT_SOURCE_DIR_LLAMA_CPP AND NOT FETCHCONTENT_SOURCE_DIR_LLAMA_CPP STREQUAL "")',
    178: 'FetchContent_Declare(',
    179: 'llama_cpp',
    180: 'GIT_REPOSITORY "https://github.com/ggml-org/llama.cpp.git"',
    181: 'GIT_TAG ${LLAMA_CPP_GIT_TAG}',
    185: 'FetchContent_MakeAvailable(llama_cpp)',
  };
  for (const [line, expected] of Object.entries(checks)) assert.equal(lines[Number(line) - 1]?.trim(), expected, file + ":" + line);
  verifyRepo(targetRoot, target); // Prove the tag itself resolves, not merely that its reviewed commit exists.
  return {
    kind: "declared-default-source-dependency", from: source.repo, fromRevision: source.revision,
    to: target.repo, toRevision: target.revision, declaredTag: target.version,
    sites: [{ file: "LLAMA_CPP_VERSION", line: 1, blob: source.blobs.LLAMA_CPP_VERSION },
      ...[112, 116, 118, 140, 180, 181, 185].map(line => ({ file, line, blob: source.blobs[file] }))],
    localOverrides: ["OLLAMA_LLAMA_CPP_SOURCE", "FETCHCONTENT_SOURCE_DIR_LLAMA_CPP"],
    configuredSource: "unknown", runtime: "not evaluated",
  };
}

// This evaluates candidate claims against a reviewed witness, not a CMake configuration.
// Caller supplies scope only: no environment-variable reads or filesystem override inspection.
export function classifyCandidate(witness, candidateRevision, override = "unknown") {
  if (override !== "absent") return { status: "unknown", reason: "local override active or unverified" };
  if (candidateRevision !== witness.toRevision) return { status: "different-revision" };
  return { status: "matches-declared-default", runtime: "not evaluated" };
}
