import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const READER = fileURLToPath(new URL("../bin/chromium-gn.py", import.meta.url));
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const SCOPE = "Bounded lexical source evidence; not an evaluated GN build, exhaustive reverse index, or runtime trace.";

function graph(name, entries, links) {
  const spacing = 232;
  const width = entries.length * spacing + 28;
  const nodes = entries.map(([id, label, repo, file], i) => ({
    id, label, repo, x: 36 + i * spacing, y: 88, w: 164, h: 80,
    status: "ok", role: "Source declaration", tech: "GN / C++", notes: SCOPE, files: [file],
  }));
  const edges = [];
  for (const [from, to, label, ref] of links) {
    const previous = edges.find(e => e.from === from && e.to === to);
    if (previous) {
      (previous.evidence.alternatives ??= []).push(ref);
      continue;
    }
    const a = nodes.find(n => n.id === from), b = nodes.find(n => n.id === to);
    edges.push({ from, to, label, flows: ["build"], evidence: { ...ref },
      file: `${ref.file}:${ref.line}`,
      pts: [[a.x + a.w, 128], [b.x, 128]], lx: (a.x + a.w + b.x) / 2, ly: 71 });

  }
  return {
    name, shortName: name, viewBox: `0 0 ${width} 226`,
    bannerTone: "warning", bannerText: SCOPE,
    zones: [{ id: "source", label: "Pinned static source", x: 14, y: 42, w: width - 28, h: 172 }],
    nodes, edges,
  };
}

export function chromiumSpec(chromium, v8, revision, v8Revision, { inventory, symbol } = {}) {
  const local = p => typeof p === "string" && p.trim();
  const pinned = r => typeof r === "string" && COMMIT.test(r);
  if (!local(chromium) || !pinned(revision)) throw Error("Expected a Chromium Git root and full lowercase commit.");
  const automatic = inventory !== undefined;
  if (automatic ? !local(inventory) || !local(symbol) || v8 !== undefined || v8Revision !== undefined
    : !local(v8) || !pinned(v8Revision) || symbol !== undefined) {
    throw Error("Use either --inventory <file.json> --symbol <name> or --v8 <repo> --v8-revision <commit>.");
  }
  const input = automatic ? ["--inventory", resolve(inventory), "--symbol=" + symbol]
    : ["--v8", resolve(v8), "--v8-revision", v8Revision];
  const result = spawnSync("python3", ["-I", READER, resolve(chromium), "--revision", revision, ...input],
    { encoding: "utf8", timeout: 90_000, maxBuffer: 128_000 });
  let identity = { chromiumCommit: revision, v8Commit: v8Revision ?? null };
  const unknown = (reason, pin) => ({ ...identity, status: "unknown", reason, scope: SCOPE, ...(pin ? { pin } : {}) });
  if (result.error?.code === "ENOENT") return unknown("python3-unavailable");
  if (result.error?.code === "ETIMEDOUT") return unknown("chromium-reader-timeout");
  if (result.status !== 0 || result.error) return unknown("chromium-reader-failed");
  const receipt = JSON.parse(result.stdout);
  if (automatic) identity = { ...identity, v8Commit: receipt.v8Commit };
  if (receipt.status !== "declared") return unknown(receipt.reason, automatic ? receipt.pin : undefined);
  v8Revision = identity.v8Commit;

  const build = graph("GN declarations", [
    ["gin", "//gin:gin", "Chromium", "gin/BUILD.gn"],
    ["v8", "//v8:v8", "V8", "BUILD.gn"],
    ["base", ":v8_base", "V8", "BUILD.gn"],
    ["base-source-set", "V8 base source set", "V8", "BUILD.gn"],
    ["definition", "V8 api.cc", "V8", "src/api/api.cc"],
  ], receipt.links.filter(([from, to]) => from !== "caller" && to !== "caller"));
  build.nodes[0].childViewId = "source-call";
  build.edges[0].evidence.mount = receipt.pin;
  build.edges[1].evidence.guardStatus = "not-evaluated";
  const source = graph("Source witness", [
    ["caller", "Gin isolate_holder.cc", "Chromium", "gin/isolate_holder.cc"],
    ["definition", "v8::Isolate::Allocate", "V8", "src/api/api.cc"],
  ], receipt.links.filter(([from]) => from === "caller"));
  source.edges[0].evidence.definition = receipt.definition;
  source.edges[0].evidence.membership = receipt.links.find(([, to]) => to === "caller")[3];

  const citation = ref => `[${ref.repository} · ${ref.file}:${ref.line}](https://github.com/${ref.repository}/blob/${ref.commit}/${ref.file}#L${ref.line})`;
  const references = [receipt.pin.evidence, ...receipt.pin.references, ...receipt.links.map(link => link[3]), receipt.definition];
  return {
    schemaVersion: "2.3.0", specVersion: "2.3", readOnly: true, locale: "en",
    project: { id: "chromium-v8-source", name: "Chromium / V8", issuePrefix: "GN", kind: "library",
      tagline: SCOPE, repos: [{ name: "Chromium", head: revision }, { name: "V8", head: v8Revision }] },
    defaultEnv: "gn", defaultNode: "gin",
    environments: { gn: build },
    views: { "source-call": { ...source, title: source.name, parentEnv: "gn" } },
    flowLabels: { all: "All", build: "Static evidence" },
    findings: [],
    evidence: { chromium: { ...identity, status: receipt.status, scope: SCOPE, pin: receipt.pin,
      ...(automatic ? { resolution: receipt.resolution, symbol } : {}) } },
    markdownSections: [{ id: "scope", title: "Scope", md: SCOPE },
      { id: "source-receipts", title: "Immutable source citations", md: references.map(ref => "- " + citation(ref)).join("\n") }],
  };
}
