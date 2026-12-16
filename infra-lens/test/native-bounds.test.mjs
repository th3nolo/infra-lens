import assert from "node:assert/strict";
import test from "node:test";
import { checkNativeCalls } from "../src/native-checks.mjs";

const scan = (code) => checkNativeCalls("toy.c", code);
const copy = "memcpy(dst, src, n);";
const inspect = (body, args = "size_t n, const char *src", buffer = "char dst[8];") =>
  scan(`void toy(${args}) { ${buffer} ${body} }`);

test("a fixed log label and a guarded copy produce no review prompts", () => {
  const lines = [
    "void toy(const char *src, size_t n) {", "  char dst[8];",
    '  sprintf(dst, "label");', "  if (n > 8) return;", "  " + copy, "}",
  ];
  assert.deepEqual(scan(lines.join("\r\n")), []);
  const [f] = inspect(copy);
  assert.equal(f.rule.id, "native-calls:memcpy");
  assert.equal(f.rule.version, 2);
  assert.equal(f.evidence.guard, undefined);
});

test("literal formats include escapes, precision, padding and the terminating byte", () => {
  for (const fmt of ['"1234567"', '"abc" "de"', '"a\\n%%"', '"%.7s", src', '"%6.2s", src', '"%c", 48']) {
    assert.deepEqual(inspect(`sprintf(dst, ${fmt});`), [], fmt);
  }
  // A field width alone does not limit string length.
  for (const fmt of ['"12345678"', '"%.8s", src', '"%2s", src', '"%8.1s", src', '"%.*s", n, src', 'src']) {
    const [f] = inspect(`sprintf(dst, ${fmt});`);
    assert.equal(f.rule.id, "native-calls:sprintf", fmt);
    assert.equal(f.rule.version, 2);
  }
  assert.equal(inspect('sprintf(dst, "abc");', "char *dst", "").length, 1);
  assert.equal(inspect('sprintf(dst + 7, "abc");').length, 1);
  assert.equal(inspect('{ char dst[2]; sprintf(dst, "abc"); }').length, 1);
});

test("direct upper bounds, clamps and enclosing conditions with stable lengths", () => {
  for (const statement of [
    "if (n > sizeof(dst)) { return; } " + copy,
    "if (n >= 9U) return; " + copy,
    "if (n > 8) n = 8; " + copy,
    "if (n <= 8) " + copy,
    "if (sizeof dst >= n) { " + copy + " }",
    "while (n < 8) { " + copy + " n++; }",
    "for (size_t n = 0; n <= 8; n++) { " + copy + " }",
  ]) assert.deepEqual(inspect(statement), [], statement);
});

test("a relevant but unverified guard keeps both the finding and exact coordinates", () => {
  const lines = [
    "void toy(const char *src, size_t n, size_t privateCapacity) {", "  char dst[8];",
    "\tif (n > privateCapacity) return;", "  " + copy, "}",
  ];
  const hits = scan(lines.join("\r\n"));
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0].evidence.guard, { file: "toy.c", line: 3, column: 2, status: "unverified" });
  assert.equal(hits[0].evidence.line, 4);
  assert.equal(hits[0].evidence.column, 3);
  assert.equal(hits[0].evidence.detail, "memcpy()");
  assert.doesNotMatch(JSON.stringify(hits), /privateCapacity/);
});

test("do not trust a loose, disabled, stale, bypassable or irrelevant condition", () => {
  for (const statement of [
    "if (n > 9) return; " + copy,
    "if (n > 8) note(); " + copy,
    "if (n > 8) return; n++; " + copy,
    "if (n <= 8 || allow) " + copy,
    "if (n > 8 && allow) return; " + copy,
    "if (allow) if (n > 8) return; " + copy,
    "if (n <= 8) { use(n); } " + copy,
    "if (n <= 8) { n = other; " + copy + " }",
    "if (n > 8) return; memcpy(dst, src, n + 1);",
    "if (n > 8) return; memcpy(dst + 4, src, n);",
    "if (n > 8) return; memcpy(dst, src + n++, n);",
    "VERIFY_CHECK(n <= 8); " + copy,
    "\n#if CHECK\nif (n > 8) return;\n#endif\n" + copy,
  ]) assert.equal(inspect(statement).length, 1, statement);
  assert.equal(inspect("if (n > sizeof(dst)) return; " + copy, "char *dst, char *src, size_t n", "").length, 1);
  assert.equal(inspect("if (n > 8) return; " + copy, "char *src, int n").length, 1);
  for (const before of [
    "if (m > 8) return;", "/* if (n > 8) return; */", 'log("if (n > 8) return;");',
  ]) assert.equal(inspect(before + copy)[0].evidence.guard, undefined);
  const functions = "void other(size_t n) { if (n > 8) return; }\nvoid toy(size_t n) { char dst[8]; " + copy + " }";
  assert.equal(scan(functions)[0].evidence.guard, undefined);
});

test("only documented, statically bounded conversions fit, including padding", () => {
  for (const format of ['"%4s", "ok"', '"%03i", 20', '"%.2s%c%.2s", src, 32, src']) {
    assert.deepEqual(inspect(`sprintf(dst, ${format});`), [], format);
  }
  for (const format of ['"%8s", "ok"', '"%08i", 1', '"%03i", variable', '"\\x25s", src']) {
    assert.equal(inspect(`sprintf(dst, ${format});`).length, 1, format);
  }
});

test("a candidate is not a proof through shadowing, signed lengths, or ambiguous scope", () => {
  for (const body of [
    "{ int n = other; if (n > 8) return; " + copy + " }",
    "{ char *dst = out; if (n > 8) return; " + copy + " }",
    "{ char dst[4]; if (n > 8) return; " + copy + " }",
    "if (n > 8) return;\n#if REASSIGN\nn++;\n#endif\n" + copy,
  ]) assert.equal(inspect(body).length, 1, body);
  const [hit] = inspect("if (n > 8) return; " + copy, "char *src, volatile size_t n");
  assert.equal(hit.evidence.guard.status, "unverified");
  const first = "void demo(size_t n, char *src) { char dst[8]; if (n > 8) return; " + copy + " }";
  const second = "void another(size_t n, char *src, char *dst) { if (n > 8) return; " + copy + " }";
  assert.deepEqual(scan(first + "\n" + second).map(x => x.evidence.line), [2]);
});

test("a known shorter source cannot justify suppressing a copy", () => {
  const arrays = "char dst[8]; char src[4];";
  assert.equal(inspect("if (n > 8) return; " + copy, "size_t n", arrays).length, 1);
  assert.deepEqual(inspect("if (n > 4) return; " + copy, "size_t n", arrays), []);
  assert.deepEqual(inspect('if (n > 4) return; memcpy(dst, "abc", n);'), []);
  assert.equal(inspect('if (n > 7) return; memcpy(dst, "abc", n);').length, 1);
});

test("a neighboring method and a bare assignment are not guards", () => {
  const code = [
    "class Test {", "  void first(size_t n) const { if (n > 8) return; }",
    "  void second(size_t n) const { char dst[8]; " + copy + " }", "};",
  ].join("\n");
  assert.equal(checkNativeCalls("toy.cc", code)[0].evidence.guard, undefined);
  assert.equal(inspect("if (n = next()) { " + copy + " }")[0].evidence.guard, undefined);
});
