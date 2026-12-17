#!/usr/bin/env python3
"""Read a bounded Chromium Gin -> V8 source trace without GN or C++ execution."""

import argparse
from bisect import bisect_right
import itertools
import json
import pathlib
import re
import runpy

deps = runpy.run_path(str(pathlib.Path(__file__).with_name("chromium-deps.py")))
Unresolved = deps["Unresolved"]
# Keep string tokens intact and discard # comments. Invalid/unbalanced syntax
# cannot be mistaken for a nearby target or dependency declaration.
GN = re.compile(r'#[^\n]*|"(?:(?:\\[^\n])|[^"\\\n])*"|[A-Za-z_][A-Za-z0-9_]*|[+\-]=|[^\s]')
CPP = re.compile(r'//[^\n]*|/\*[\s\S]*?\*/|"(?:\\[\s\S]|[^"\\])*"|\'(?:\\[\s\S]|[^\'\\])*\'')
V8_URLS = {"https://chromium.googlesource.com/v8/v8.git", "https://chromium.googlesource.com/v8/v8"}
PROPERTIES = {"sources", "deps", "public_deps"}
GN_KINDS = {"component", "group", "v8_component", "v8_source_set"}


def tokens(source):
    matches = GN.finditer(source)
    starts = [0] + [m.end() for m in re.finditer("\n", source)]
    result = []
    stack, closes = [], {}
    for m in matches:
        value = m[0]
        if value.startswith("#"):
            continue
        if len(result) >= 125_000 or value == '"':
            raise Unresolved("unsupported-gn-syntax-or-budget")
        index = len(result)
        result.append((value, bisect_right(starts, m.start())))
        if value in ("(", "[", "{"):
            stack.append((value, index))
        elif value in (")", "]", "}"):
            if not stack or stack[-1][0] != {")": "(", "]": "[", "}": "{"}[value]:
                raise Unresolved("unbalanced-gn")
            closes[stack.pop()[1]] = index
    if stack:
        raise Unresolved("unbalanced-gn")
    return result, closes


def target_items(source, name, expected_kinds, property_name, member):
    ts, closes = tokens(source)
    values = [t[0] for t in ts]
    records = []
    for i in range(len(values) - 4):
        if values[i+1:i+5] != ["(", json.dumps(name), ")", "{"]:
            continue
        kind = values[i]
        if kind not in GN_KINDS:
            raise Unresolved("unsupported-gn-target:" + name)
        # Inspect only immediate list statements; nested branches and computed
        # source sets are not silently treated as unconditional declarations.
        matches = []
        j = i + 5
        while j < closes[i+4]:
            if (values[j] in PROPERTIES and values[j] == property_name
                    and values[j+1:j+3] == ["=", "["]):
                k = j + 2
                literal = values[k+1:closes[k]]
                if all(re.fullmatch(r'"[^"\\$]+"', item) if n % 2 == 0 else item == ","
                       for n, item in enumerate(literal)):
                    matches.extend(ts[k+1+n][1] for n, item in enumerate(literal)
                                   if n % 2 == 0 and item == json.dumps(member))
            j = closes.get(j, j) + 1
        if len(matches) != 1:
            reason = ("conditional-or-unsupported-gn-item"
                      if not matches and json.dumps(member) in values[i+5:closes[i+4]]
                      else "missing-or-ambiguous-direct-gn-item")
            raise Unresolved(reason + ":" + name + ":" + member)
        records.append((kind, matches[0]))
    if sorted(kind for kind, _ in records) != sorted(expected_kinds):
        raise Unresolved("missing-or-ambiguous-gn-target:" + name)
    return records


def trace(args, receipt):
    sources = {}
    def read(repo, root, revision, file):
        try:
            blob, data = deps["read_git"](root, revision, file)
            source = data.decode("utf-8")
        except (Unresolved, UnicodeError) as exc:
            raise Unresolved(repo + ":" + file + ":" + str(exc)) from None
        sources[repo, file] = (revision, blob, source.split("\n"))
        return source

    def cite(repo, file, line):
        rev, blob, lines = sources[repo, file]
        return {"kind": "declaration", "repository": repo, "commit": rev, "blob": blob,
                "file": file, "line": line, "excerpt": lines[line-1].strip()}

    chromium = "chromium/chromium"
    v8 = "v8/v8"
    root = read(chromium, args.chromium, args.revision, "DEPS")
    pin = deps["classify"](root.encode(), "src/v8")
    receipt["pin"] = {**pin, "evidence": cite(chromium, "DEPS", pin["mountLine"]),
                      "references": [cite(chromium, "DEPS", line) for line in
                                     sorted({pin["expressionLine"], *pin["variableLines"].values()} - {pin["mountLine"]})]}
    if pin["repositoryUrl"] not in V8_URLS:
        raise Unresolved("unsupported-v8-origin")
    if pin["sourceCommit"] != args.v8_revision:
        raise Unresolved("v8-revision-does-not-match-deps")
    gin = read(chromium, args.chromium, args.revision, "gin/BUILD.gn")
    v8_gn = read(v8, args.v8, args.v8_revision, "BUILD.gn")
    gin_cc = "gin/isolate_holder.cc"
    v8_cc = "src/api/api.cc"
    call_src = read(chromium, args.chromium, args.revision, gin_cc)
    def_src = read(v8, args.v8, args.v8_revision, v8_cc)

    def gn(repo, file, data, target, kinds, prop, item):
        return [cite(repo, file, line) for _, line in target_items(data, target, kinds, prop, item)]

    membership = gn(chromium, "gin/BUILD.gn", gin, "gin", ["component"], "sources", "isolate_holder.cc")[0]
    mount = gn(chromium, "gin/BUILD.gn", gin, "gin", ["component"], "public_deps", "//v8")[0]
    # These are two lexical declarations, not a platform/toolchain resolution.
    variants = gn(v8, "BUILD.gn", v8_gn, "v8", ["group", "v8_component"], "public_deps", ":v8_base")
    base = gn(v8, "BUILD.gn", v8_gn, "v8_base", ["group"], "public_deps", ":v8_base_without_compiler")[0]
    implementation = gn(v8, "BUILD.gn", v8_gn, "v8_base_without_compiler", ["v8_source_set"], "sources", v8_cc)[0]

    def cpp(repo, file, data, pattern):
        # Fixed source convention; mask ordinary comments/strings and decline
        # raw strings entirely rather than infer across unsupported C++ syntax.
        if re.search(r'\b(?:u8|u|U|L)?R"', data):
            raise Unresolved("unsupported-cpp-raw-string:" + file)
        clean = CPP.sub(lambda m: "".join("\n" if c == "\n" else " " for c in m[0]), data)
        matches = list(itertools.islice(re.finditer(pattern, clean, re.M), 2))
        if len(matches) != 1:
            raise Unresolved("missing-or-ambiguous-cpp-witness:" + file)
        return cite(repo, file, clean.count("\n", 0, matches[0].start()) + 1)

    call = cpp(chromium, gin_cc, call_src, r"^[ \t]*isolate_[ \t]*=[ \t]*v8::Isolate::Allocate\(\)[ \t]*;")
    definition = cpp(v8, v8_cc, def_src, r"^Isolate\*[ \t]+Isolate::Allocate\(\)[ \t]*\{")
    receipt.update(status="declared", links=[
        ["gin", "caller", "Lists source", membership],
        ["gin", "v8", "Declares //v8 at pin", mount],
        *[["v8", "base", "Declares :v8_base", ref] for ref in variants],
        ["base", "base-source-set", "Lists source set", base],
        ["base-source-set", "definition", "Lists implementation", implementation],
        ["caller", "definition", "Names Isolate::Allocate", call],
    ], definition=definition)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chromium")
    parser.add_argument("--v8", required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--v8-revision", required=True)
    args = parser.parse_args()
    if not deps["OBJECT"].fullmatch(args.revision) or not deps["OBJECT"].fullmatch(args.v8_revision):
        parser.error("Expected two full lowercase Git commit IDs.")
    result = {"status": "unknown", "chromiumCommit": args.revision, "v8Commit": args.v8_revision}
    try:
        trace(args, result)
    except Unresolved as exc:
        result["reason"] = str(exc)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
