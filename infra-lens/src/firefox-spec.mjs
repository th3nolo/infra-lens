import { execFileSync } from "node:child_process";
import { basename, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { autoLayoutSpec } from "./layout.mjs";
import { firefoxSourceNotes, firefoxSourceView } from "./firefox-source-view.mjs";

const PIN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PATH = /^[A-Za-z0-9_.+@-]+(?:\/[A-Za-z0-9_.+@-]+)*$/;
const reader = fileURLToPath(new URL("../bin/firefox-build.py", import.meta.url));
const limitations = "Focused static evidence only. A top-level declaration does not prove build activation or a runtime call.";
const withinScope = row => row.status === "declared" && row.context === "top_level" && row.kind !== "header-search";
const safe = path => typeof path === "string" && PATH.test(path) &&
  !path.split("/").some(part => [".", "..", ".git"].includes(part.toLowerCase()));

export function firefoxSpec(repoPath, { revision, buildFile, buildTarget, projectName, orgName } = {}) {
  if (typeof revision !== "string" || !PIN.test(revision)) throw Error("Firefox build evidence requires a full commit ID.");
  const explicit = buildFile !== undefined || buildTarget !== undefined;
  if (explicit && (!safe(buildFile) || !safe(buildTarget))) throw Error("Pass a safe buildFile and buildTarget together.");
  const root = resolve(repoPath);
  const args = ["-I", reader, root, "--revision", revision, "--graph",
    ...(explicit ? ["--file", buildFile, "--target", buildTarget] : [])];
  let result;
  try {
    result = JSON.parse(execFileSync("python3", args, { encoding: "utf8", windowsHide: true,
      timeout: 90_000, maxBuffer: 256 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
  } catch {
    throw Error("Could not read pinned Firefox build evidence. Verify Git/Python 3.9+ and that scoped Git blobs are available locally.");
  }
  if (!result.files.length) throw Error("No scoped build declarations could be read at this commit.");
  const name = projectName || basename(root);
  const vendor = result.mozWebrtcVendoring;
  const retained = result.declarations.filter(row => !withinScope(row));
  const nodes = result.files.map(({ file, buildFile: build, generatedLine }, i) => {
    const vendored = file.startsWith("third_party/libwebrtc/");
    const role = generatedLine ? "Generated GN build" : vendored && !build ? "Vendored source" : build
      ? "Firefox build declaration" : "Local source";
    const label = build ? posix.basename(posix.dirname(file)) : posix.basename(file);
    const files = vendored && vendor.status === "reported_base" ? [file, vendor.file] : [file];
    const provenance = files.length > 1 ? ` · Mozilla-reported base ${vendor.base} (${vendor.file}:${vendor.line}); not an exact patched tree` : "";
    const conditions = retained.filter(row => row.file === file && row.context === "unknown")
      .map(row => " · context unknown at " + file + ":" + row.line);
    return { id: `moz-${i + 1}`, label: (label === "." ? posix.basename(file) : label).slice(0, 26), status: "ok",
      sub: role, badge: vendored ? "Mozilla vendor tree" : "Firefox tree", role,
      tech: build ? "moz.build" : "Repository source", location: posix.dirname(file), files,
      ...(build ? { buildFiles: [file] } : {}),
      notes: file + (generatedLine ? `:${generatedLine} (generation marker)` : "") + provenance + conditions.join("") };
  });
  const byFile = new Map(result.files.map(({ file }, i) => [file, nodes[i].id]));
  const edges = result.declarations.filter(withinScope).map(row => ({
    from: byFile.get(row.file), to: byFile.get(row.target), label: {
      directory: "Declares build directory", include: "Includes build fragment", source: "Lists source file",
    }[row.kind],
    kind: "moz-build-" + row.kind, flows: ["build"], file: row.file + ":" + row.line,
    source: row.target, target: row.target, buildResolution: "declared-moz-build",
    pinnedBuild: { revision, declarationBlob: row.blob, targetBlob: row.targetBlob },
    evidence: { kind: "build", file: row.file, line: row.line, excerpt: null },
  }));
  const metadata = vendor.status === "reported_base"
    ? `Mozilla's ${vendor.abbreviated ? "abbreviated " : ""}reported base: \`${vendor.base}\` (${vendor.file}:${vendor.line}). Not an exact patched tree or a Chromium pin.`
    : "Mozilla's upstream base could not be established for this scope.";
  const sourceView = firefoxSourceView(result.sourceWitness);
  const notes = [
    `Revision: \`${revision}\`. ${limitations}`, "", metadata, "",
    ...edges.map(e => `- \`${e.file}\` → \`${e.target}\` (${e.label}; configured activation not evaluated)`),
    ...retained.map(row => `- Evidence only: \`${row.file}:${row.line}\` → \`${row.kind === "header-search" ? posix.dirname(row.target) : row.target}\` (${row.kind}; ${row.status === "target_unavailable" ? "target unavailable" : row.context === "unknown" ? "context unknown" : "header-search declaration, not file dependency"}${row.guardLines.length ? `; guard lines ${row.guardLines.join(", ")}` : ""})`),
    ...result.gaps.map(gap => `- Not resolved: \`${gap.file}\` → \`${gap.target}\` (${gap.reason})`),
    ...firefoxSourceNotes(result.sourceWitness),
  ];
  return autoLayoutSpec({
    schemaVersion: "2.3.0", specVersion: "2.3", locale: "en", readOnly: true,
    project: { id: "firefox-build", name, org: orgName || "Organization",
      tagline: "Focused Firefox build evidence", subtitle: limitations,
      repos: [{ name, head: revision, stack: "Firefox moz.build" }] },
    reviewScope: { role: "Build evidence reviewer", sections: {
      topology: { status: "assessed", evidence: "Tracked Git blobs in the explicitly bounded build slice." },
      findings: { status: "unknown", reason: "Build declarations are not a repository security or operational assessment." },
    } },
    defaultEnv: "build", defaultNode: nodes[0].id,
    flowLabels: { all: "All", build: "Build declarations", ...(sourceView ? { "source-call": "Reviewed source call" } : {}) },
    environments: { build: {
      name: "Firefox Build Evidence", shortName: "Build",
      bannerTone: "warning", bannerText: limitations + (retained.length ? ` ${retained.length} observation(s) kept as evidence only.` : ""),
      nodes, edges,
    }, ...(sourceView ? { "webrtc-source": sourceView } : {}) },
    evidence: { firefoxBuild: { ...result, limits: limitations } },
    markdownSections: [{ id: "firefox-build", title: "Pinned Firefox build declarations", md: notes.join("\n") }],
  });
}
