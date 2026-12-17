import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { scanRepository, VALID_REPO_KINDS } from "../src/scanner.mjs";
import { sourceLanguage } from "../src/scan-inputs.mjs";
import { exportMarkdown, generateTickets, groupNativeFindings, TOOL_DEFINITIONS } from "../src/engine.mjs";
import { buildResources } from "../src/mcp-server.mjs";

function scan(t, files, opts) {
  const root = mkdtempSync(join(tmpdir(), "infra-profile-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const spec = scanRepository(root, "demo", "Org", opts);
  const { coverage, languageStatsAll } = spec.project;
  const inventory = {};
  for (const file of coverage.analyzed) {
    const language = sourceLanguage(file);
    if (language) inventory[language] = (inventory[language] || 0) + 1;
  }
  assert.deepEqual(languageStatsAll, inventory);
  assert.doesNotMatch(JSON.stringify(spec), /covers 0 of 0/);
  return spec;
}

test("scripts-only applications have a stack without enabling product signals", t => {
  const files = { "requirements.txt": "", "tests/test_app.py": "", "scripts/test_script.py": "" };
  for (let i = 0; i < 10; i++) files["scripts/run" + i + ".py"] = "import flask\nsentry_sdk.init()";
  const { project, evidence } = scan(t, files);
  assert.equal(project.kind, "library");
  assert.equal(project.stack, "Python");
  assert.equal(project.languageStatsScope, "scripts");
  assert.deepEqual(project.languageStats, { Python: 10 });
  assert.deepEqual(project.languageStatsAll, { Python: 12 });
  assert.match(project.kindSignal, /requirements\.txt.*scripts\/.*10/);
  assert.equal(evidence.httpServer, false);
  assert.equal(evidence.controls.otel.status, "not-detected");
  assert.equal(scan(t, { "scripts/entry.py": "" }).project.stack, "Python");
  assert.equal(scan(t, { "requirements.txt": "", "tests/test.py": "" }).project.stack, "Unknown");
  assert.equal(scan(t, { "package.json": "{}" }).project.kind, "library");
  const mixed = scan(t, { ...files, "app.ts": "", "build.yml": "name: build" });
  assert.equal(mixed.project.stack, "Node/TS");
  assert.deepEqual(mixed.project.languageStats, { "Node/TS": 1 });
  assert.deepEqual(mixed.project.languageStatsAll, { "Node/TS": 1, Python: 12 });
  assert.match(mixed.project.subtitle, /Python: 12 analyzed \(0 product\)/);
});

test("kernel classification uses root structure and counts rather than one source path", t => {
  const tree = {
    Makefile: "VERSION = 7\r\nPATCHLEVEL = 4\r\nSUBLEVEL = 0\r\n",
    Kconfig: "config CORE\n", Kbuild: "obj-y += kernel/\n",
    "kernel/start.c": "", "kernel/start.S": "", "virt/lib/irq.c": "", "tools/generator.c": "",
    "scripts/helper.py": "", "tools/small.h": "",
  };
  const spec = scan(t, tree);
  const { project } = spec;
  assert.equal(project.kind, "os-kernel");
  assert.match(project.kindSignal, /Kbuild.*Kconfig.*4 C sources/);
  assert.doesNotMatch(project.kindSignal, /virt\/lib/);
  assert.equal(project.stack, "C + Assembly");
  assert.deepEqual(project.languageStats, { C: 2, Assembly: 1 });
  assert.deepEqual(project.languageStatsAll, { C: 4, Assembly: 1, Python: 1 });
  assert.match(exportMarkdown(spec), /C: 4 analyzed \(2 product\)/);
  assert.equal(spec.findings.some(f => f.evidence.kind === "absent"), false);
  assert.equal(project.appliedRules.applied.includes("rate-limiting"), false);
  const graph = spec.environments.detected;
  assert.ok(graph.nodes.length > 0);
  assert.ok(!graph.nodes.some(node => node.id === "client"));
  assert.ok(!graph.edges.some(edge => edge.from === "client" || edge.to === "client"));
  assert.equal(scan(t, { "arch/arm/a.c": "", "kernel/boot.c": "", "include/linux/k.h": "" }).project.kind, "os-kernel");
  assert.equal(scan(t, { ...tree, Makefile: "obj-y += net.o\n" }).project.kind, "unknown");
  assert.equal(scan(t, { ...tree, Kconfig: "", Kbuild: "", Makefile: "# VERSION = 7\nPATCHLEVEL = 1\nSUBLEVEL = 0" }).project.kind, "unknown");
  assert.equal(scan(t, tree, { kind: "cli" }).project.kind, "cli");
  const tool = TOOL_DEFINITIONS.find(x => x.name === "infra_scan_repo");
  assert.deepEqual(tool.inputSchema.properties.kind.enum, VALID_REPO_KINDS);
  assert.ok(VALID_REPO_KINDS.includes("os-kernel"));
  assert.equal(scan(t, { "app.py": "" }, { kind: "os-kernel" }).project.kind, "os-kernel");
});

test("the dominant source example comes from the largest directory, including when paths sort differently", t => {
  const spec = scan(t, { "a/lib/demo.c": "", "z/main.c": "", "z/more.h": "" });
  assert.match(spec.project.kindSignal, /3.*z\/main\.c/);
  assert.doesNotMatch(spec.project.kindSignal, /a\/lib/);
});

test("names, comments, headers, examples and string literals cannot configure controls", t => {
  const { evidence, markdownSections } = scan(t, {
    "kernel/ratelimit.c": "#include <linux/ratelimit.h>\n// KMS dumb buffers\nint sof_dfsentry_read();\n/* Sentry.init(); */",
    "src/budget.py": "# boto3.client('kms')\nquota = 'slowapi.Limiter()'\n\"\"\"sentry_sdk.init()\"\"\"",
    "index.ts": "const example = 'new NodeSDK()';\n/* new KMSClient({}); */\nmyrateLimit({});",
    "tests/test.ts": "new NodeSDK(); new KMSClient({}); rateLimit({});",
    "config.tf": "# resource \"aws_kms_key\" \"example\" {}",
    "nginx.conf": "# limit_req zone=example;",
  });
  for (const key of ["kms", "otel", "rateLimit"]) {
    assert.equal(evidence.controls[key].status, "not-detected");
    assert.deepEqual(evidence.files[key], []);
  }
  assert.doesNotMatch(markdownSections[0].md, /\*\* Detected/);
});

test("imports and dependencies are declarations, not configured controls", t => {
  const spec = scan(t, {
    "app.ts": "import { KMSClient } from '@aws-sdk/client-kms';\nconst middleware = require('express-rate-limit');",
    "package.json": JSON.stringify({ dependencies: { "@opentelemetry/sdk-node": "1.0.0" } }),
  });
  for (const key of ["kms", "otel", "rateLimit"]) {
    assert.equal(spec.evidence.controls[key].status, "declared");
    assert.deepEqual(spec.evidence.files[key], []);
  }
  assert.equal(exportMarkdown(spec).match(/Declared only/g).length, 3);
});

test("masked comments and neighboring settings stay out of control citations", t => {
  const spec = scan(t, {
    "app.js": [
      "function rateLimit({ zone }) {}",
      "/* Sentry.init({}) */",
      "Sentry.init /* private note */ ({ dsn: 'private setting' });",
      "const unused = 'boto3.client(\"kms\")';",
    ].join("\n"),
  });
  const { controls } = spec.evidence;
  assert.equal(controls.otel.line, 3);
  assert.equal(controls.otel.excerpt, "Sentry.init");
  assert.equal(controls.rateLimit.status, "not-detected");
  assert.equal(controls.kms.status, "not-detected");
  assert.doesNotMatch(JSON.stringify(controls) + exportMarkdown(spec), /private/);
});

test("each detected control has a verifiable citation without copying the rest of the line", t => {
  for (const files of [
    { "server.ts": "import * as Sentry from '@sentry/node';\r\nSentry.init({dsn: 'private'});\r\nnew KMSClient({});\r\nrateLimit({});" },
    { "api.py": "import sentry_sdk\nsentry_sdk.init()\nkey = boto3.client('kms')\nlimiter = slowapi.Limiter()" },
    { "main.tf": 'resource "aws_kms_key" "service" {}', "nginx.conf": "limit_req zone=service;", "telemetry.ts": "new NodeSDK({});" },
  ]) {
    const spec = scan(t, files);
    const md = exportMarkdown(spec);
    assert.doesNotMatch(md, /private/);
    for (const key of ["kms", "otel", "rateLimit"]) {
      const { status, file, line, column, excerpt } = spec.evidence.controls[key];
      assert.equal(status, "configured", key);
      assert.ok(excerpt.length > 0);
      assert.ok(files[file].split("\n")[line - 1].slice(column - 1).startsWith(excerpt));
      assert.ok(md.includes(file + ":" + line) && md.includes(excerpt));
      assert.deepEqual(spec.evidence.files[key], [file]);
    }
  }
});

test("directives, prototypes and header declarations produce no native review prompts", t => {
  const macros = [
    "#define memcpy(d,s,n) __builtin_memcpy(d,s,n)",
    "  # define COPY(d,s,n) \\",
    "    memcpy(d,s,n)",
    "extern char *strcpy(char *, const char *);",
    "extern void *memcpy(void *dst, const void *src, size_t n);",
  ].join("\r\n");
  const spec = scan(t, {
    "usr/dummy-include/string.h": macros,
    "copy.c": macros,
    "include/demo.h": macros + "\r\nstatic inline void f(char *a, char *b) { strcpy(a, b); }\r\n",
  });
  assert.deepEqual(spec.findings.map(f => f.file), ["include/demo.h:6"]);
});

// The 26-A labels predate this fix. UNIT stands for a body, DECL for a type,
// and ◇ for an inert token. Empty expectations are negative controls.
// Keep the original paths, CRLFs and columns so misses cannot cancel extras.
test("all 190 labeled native fixtures retain their annotated sites and display groups", t => {
  const fixtures = JSON.parse(readFileSync(new URL("fixtures/native-sites.json", import.meta.url), "utf8"));
  const files = Object.fromEntries(fixtures.map(({ file, text }) => [file, text]));
  assert.equal(Object.keys(files).length, 190);
  const spec = scan(t, files);
  assert.deepEqual(spec.project.coverage.analyzed, Object.keys(files).sort());
  const actual = new Map();
  for (const f of spec.findings.filter(f => f.category === "Native code")) {
    const { file, line, column, detail } = f.evidence;
    assert.equal(f.file, file + ":" + line);
    if (!actual.has(file)) actual.set(file, []);
    actual.get(file).push({ api: detail.slice(0, -2), line, column });
  }
  const mismatches = fixtures.filter(({ file, expected }) =>
    !isDeepStrictEqual(actual.get(file) || [], expected));
  assert.deepEqual(mismatches.map(c => c.file), []);
  assert.equal(actual.size, 63);
  assert.equal([...actual.values()].flat().length, 66);

  // Three fixtures have two sites each. Two columns share a line, two
  // lines share an API, and two APIs on one line must stay separate.
  const groups = groupNativeFindings(spec.findings);
  assert.equal(groups.length, 64);
  const pairs = groups.filter(g => g.sites.length === 2);
  assert.deepEqual(pairs.map(g => g.lines.size).sort(), [1, 2]);
  assert.deepEqual(groups.flatMap(g => g.sites.map(f => f.id)).sort(), spec.findings.map(f => f.id).sort());
  assert.match(exportMarkdown(spec), /66 occurrences in 64 groups\./);

  const locations = fixtures.flatMap(({ file, expected }) =>
    expected.map(({ line, column }) => `${file}:${line}:${column}`));
  assert.deepEqual(generateTickets(spec).tickets.map(t => t.evidence).sort(), locations.sort());
  const summary = buildResources(spec).find(r => r.uri.endsWith("/summary.md"));
  assert.equal(summary.read(), exportMarkdown(spec, { fullFindings: true }));
});

test("block prototypes and inclusion scopes are distinct from calls in bodies", t => {
  const files = {
    "src/unit.c": [
      "void example() {",
      "  typedef int Result;",
      "  extern Result system(int);",
      "  if (active) return system(◇);",
      "  Result *gets(Result *);",
      "  flag && system(◇);",
      "  return system(◇);",
      "}",
    ].join("\n"),
    "include/sub/inline.c": [
      "const int item = system(◇);",
      "int entries[] = { system(◇) };",
      "inline int foo() { if (active) { return system(◇); } }",
    ].join("\n"),
    "usr/dummy-include/sub/view.cpp": [
      'extern "C" {',
      "  extern Result system(◇);",
      "  int item = system(◇);",
      "  inline int fn() { return system(◇); }",
      "}",
    ].join("\n"),
    "src/include/view.hpp": [
      "namespace sample {",
      "  struct Example {",
      "    Result system(◇);",
      "    Result run() const { return system(◇); }",
      "  };",
      "}",
    ].join("\n"),
    "not-include/ok.c": "int item = system(◇);",
  };
  const got = scan(t, files).findings.filter(f => f.category === "Native code");
  assert.deepEqual(got.map(f => f.file).sort(), [
    "include/sub/inline.c:3", "not-include/ok.c:1", "src/include/view.hpp:4",
    "src/unit.c:4", "src/unit.c:6", "src/unit.c:7", "usr/dummy-include/sub/view.cpp:4",
  ]);
});

test("an included statement fragment retains both conditional arms and ends at the closing brace", t => {
  const spec = scan(t, {
    "include/fragment.h": [
      "if (condition) {",
      "  system(◇);",
      "} else /* included branch */ {",
      "  system(◇);",
      "}",
      "LABEL = system(◇);",
      "do { system(◇); } while (condition);",
    ].join("\n"),
  });
  const native = spec.findings.filter(f => f.category === "Native code");
  assert.deepEqual(native.map(f => f.evidence.line), [2, 4, 7]);
});

test("JavaScript assets stay in language totals without contributing service signals", t => {
  const s = scan(t, {
    "app.js": "export const version = 1;",
    "public/vendor.min.js": "require('express')",
    "js/bignumber.js": "/* bignumber.js v2.0.3 https://github.com/MikeMcl/bignumber.js/LICENCE */\nrequire('express')",
    "rpc/testdata/tracer.js": "require('express')",
  });
  assert.deepEqual(s.project.languageStats, { "Node/TS": 1 });
  assert.deepEqual(s.project.languageStatsAll, { "Node/TS": 4 });
  assert.deepEqual(s.project.languageStatsExcluded, { "Node/TS": 3 });
  assert.equal(s.evidence.httpServer, false);
  assert.match(exportMarkdown(s), /3 excluded/);
});

test("Go embed directives, vendor trees and minified content are inventory only", t => {
  const s = scan(t, {
    "go.mod": "module sample",
    "web/z.go": 'package web\nimport "embed"\n//go:embed *.js static/index.html\nvar files embed.FS',
    "web/a.js": "require('express')",
    "internal/testhelper/helper_test.go": "package testhelper",
    "internal/testhelper/makeTest.js": "require('express')",
    "scripts/bundle.js": "a();".repeat(150),
    "vendor/js/dep.js": "require('express')",
    "assets/plain.js": "module.exports = true",
    "client/index.ts": "export const data = 1;",
  });
  assert.deepEqual(s.project.languageStats, { Go: 1, "Node/TS": 2 });
  assert.equal(s.project.languageStatsAll["Node/TS"], 6);
  assert.equal(s.evidence.httpServer, false);
  assert.equal(scan(t, {"scripts/bundle.js":"a();".repeat(150)}).project.stack, "Unknown");
  const plain = scan(t, {
    "go.mod":"module sample",
    "main.go":'package main\nimport _ "embed"\nvar s = `\n//go:embed *.js\n`',
    "app.js":"require('express')",
  });
  assert.equal(plain.evidence.httpServer, true);
});

test("native levels and explanations survive mixed severities for one rule", t => {
  const s = scan(t, { "demo.c": `void f(char *cmd) {
    gets(cmd);
    system(cmd);
    system("help");
    char a[8]; char b[8];
    memcpy(a, b, min(sizeof(a), sizeof(b)));
  }` });
  assert.deepEqual(s.findings.map(f => f.sev), ["critical", "high", "medium", "low"]);
  assert.match(exportMarkdown(s), /critical 1 · high 1 · medium 1 · low 1/);
  assert.match(s.scanMeta.rules["native-calls:system"].severityRule, /high.*medium/i);
  assert.ok(s.findings.every(f => f.file === "demo.c:" + f.evidence.line));
});
