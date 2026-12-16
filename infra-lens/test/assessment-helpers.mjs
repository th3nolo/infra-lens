import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const examplePath = "infra-lens/examples/acme-saas.json";
export const example = () => JSON.parse(readFileSync(examplePath, "utf8"));

export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "infra-report-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}

export function strict(t, spec, expected) {
  const file = join(scratch(t), "case.json");
  writeFileSync(file, JSON.stringify(spec));
  const run = spawnSync(process.execPath, [".agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs",
    file, "--strict"], { windowsHide: true, encoding: "utf8" });
  assert.equal(run.status, expected ? 1 : 0, run.stdout + run.stderr);
  if (expected) assert.match(run.stdout, expected);
}

export function cli(...args) {
  const run = spawnSync(process.execPath, ["infra-lens/bin/infra-lens.mjs", ...args], { windowsHide: true, encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return run.stdout;
}
