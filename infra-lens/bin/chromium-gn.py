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


def target_items(source, name, expected_kinds, property_name, member, *,
                 alternate_properties=(), alternate_kind_profiles=()):
    ts, closes = tokens(source)
    values = [t[0] for t in ts]
    records = []
    member_token = json.dumps(member)
    properties = {property_name, *alternate_properties}
    profiles = [sorted(expected_kinds), *(sorted(profile) for profile in alternate_kind_profiles)]
    supported_kinds = GN_KINDS | {kind for profile in alternate_kind_profiles for kind in profile}
    widened = bool(alternate_properties or alternate_kind_profiles)
    for i in range(len(values) - 4):
        if values[i+1:i+5] != ["(", json.dumps(name), ")", "{"]:
            continue
        kind = values[i]
        if kind not in supported_kinds:
            raise Unresolved("unsupported-gn-target:" + name)
        # Inspect only immediate list statements; nested branches and computed
        # source sets are not silently treated as unconditional declarations.
        matches = []
        assignments = {}
        end = closes[i+4]
        j = i + 5
        while j < end:
            if values[j] in properties and values[j+1] == "=":
                assignments[values[j]] = assignments.get(values[j], 0) + 1
            if (values[j] in PROPERTIES and values[j] in properties
                    and values[j+1:j+3] == ["=", "["]):
                k = j + 2
                literal = values[k+1:closes[k]]
                continued = widened and closes[k] + 1 < end and values[closes[k] + 1] == "+"
                if not continued and all(re.fullmatch(r'"[^"\\$]+"', item) if n % 2 == 0 else item == ","
                                         for n, item in enumerate(literal)):
                    matches.extend((values[j], ts[k+1+n][1]) for n, item in enumerate(literal)
                                   if n % 2 == 0 and item == member_token)
            j = closes.get(j, j) + 1
        if len(matches) != 1 or (widened and values[i+5:end].count(member_token) != 1):
            reason = ("conditional-or-unsupported-gn-item"
                      if not matches and member_token in values[i+5:end]
                      else "missing-or-ambiguous-direct-gn-item")
            raise Unresolved(reason + ":" + name + ":" + member)
        prop, line = matches[0]
        if widened and assignments[prop] != 1:
            raise Unresolved("missing-or-ambiguous-direct-gn-item:" + name + ":" + member)
        records.append((kind, prop, line))
    if sorted(kind for kind, _, _ in records) not in profiles:
        raise Unresolved("missing-or-ambiguous-gn-target:" + name)
    return records


V8_ORIGINS = V8_URLS | {"https://github.com/v8/v8.git", "https://github.com/v8/v8", "git@github.com:v8/v8.git"}
WITNESS = "v8::Isolate::Allocate"


def resolve_v8(inventory, pinned):
    catalog = pathlib.Path(inventory)
    try:
        with catalog.open("rb") as stream:
            data = stream.read(262145)
        if len(data) > 262144:
            raise ValueError("inventory too large")
        manifest = json.loads(data)
        rows = manifest.get("repositories") if isinstance(manifest, dict) else None
        if (not isinstance(manifest, dict) or type(manifest.get("version")) is not int or manifest["version"] != 1
                or not isinstance(rows, list) or not 1 <= len(rows) <= 100):
            raise ValueError("expected version 1 inventory")
        if any(not isinstance(row, dict) or not isinstance(row.get("repo"), str) for row in rows):
            raise ValueError("invalid repository entry")
    except (OSError, ValueError, RecursionError):
        raise Unresolved("invalid-or-unavailable-authorized-inventory") from None

    candidates = [row for row in rows if row["repo"].lower() == "v8/v8"]
    exact = [row for row in candidates if row.get("revision") == pinned]
    if len(exact) > 1:
        raise Unresolved("ambiguous-v8-inventory-pin")
    if not exact:
        raise Unresolved("v8-pin-not-in-inventory" if candidates else "v8-repository-not-in-inventory")
    row = exact[0]
    checkout = row.get("checkout")
    if not isinstance(checkout, str) or not checkout.strip() or "\x00" in checkout:
        raise Unresolved("invalid-v8-inventory-checkout")
    root = str(catalog.absolute().parent / checkout)
    git = deps["git_read"]
    try:
        if git(root, "rev-parse", "--show-prefix").strip() or \
           git(root, "rev-parse", "--verify", pinned + "^{commit}").strip() != pinned.encode("ascii"):
            raise Unresolved("v8-inventory-checkout-does-not-contain-pin")
    except Unresolved:
        raise Unresolved("v8-inventory-checkout-does-not-contain-pin") from None
    try:
        origins = git(root, "config", "--local", "--get-all", "remote.origin.url").decode("utf-8").splitlines()
    except (Unresolved, UnicodeError):
        origins = []
    if len(origins) != 1 or origins[0] not in V8_ORIGINS:
        raise Unresolved("v8-inventory-origin-mismatch")
    return root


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
    if args.inventory is not None:
        receipt["v8Commit"] = args.v8_revision = pin["sourceCommit"]
        args.v8 = resolve_v8(args.inventory, args.v8_revision)
        receipt["resolution"] = "committed-deps-and-authorized-inventory"
    if pin["sourceCommit"] != args.v8_revision:
        raise Unresolved("v8-revision-does-not-match-deps")
    gin = read(chromium, args.chromium, args.revision, "gin/BUILD.gn")
    v8_gn = read(v8, args.v8, args.v8_revision, "BUILD.gn")
    gin_cc = "gin/isolate_holder.cc"
    v8_cc = "src/api/api.cc"
    call_src = read(chromium, args.chromium, args.revision, gin_cc)
    def_src = read(v8, args.v8, args.v8_revision, v8_cc)

    def gn(repo, file, data, target, kinds, prop, item, **allowed):
        return [{**cite(repo, file, line),
                 "gn": {"target": target, "targetKind": kind, "property": declared_prop, "member": item}}
                for kind, declared_prop, line in target_items(data, target, kinds, prop, item, **allowed)]

    membership = gn(chromium, "gin/BUILD.gn", gin, "gin", ["component"], "sources", "isolate_holder.cc")[0]
    mount = gn(chromium, "gin/BUILD.gn", gin, "gin", ["component"], "public_deps", "//v8")[0]
    # These are two lexical declarations, not a platform/toolchain resolution.
    variants = gn(v8, "BUILD.gn", v8_gn, "v8", ["group", "v8_component"], "public_deps", ":v8_base",
                  alternate_properties=("deps",))
    base = gn(v8, "BUILD.gn", v8_gn, "v8_base", ["group"], "public_deps", ":v8_base_without_compiler")[0]
    implementation = gn(v8, "BUILD.gn", v8_gn, "v8_base_without_compiler", ["v8_source_set"], "sources", v8_cc,
                        alternate_kind_profiles=(("v8_cluster_source_set",),))[0]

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
    parser.add_argument("--v8")
    parser.add_argument("--inventory")
    parser.add_argument("--symbol")
    parser.add_argument("--revision", required=True)
    parser.add_argument("--v8-revision")
    args = parser.parse_args()
    if not deps["OBJECT"].fullmatch(args.revision):
        parser.error("Expected a full lowercase Chromium commit ID.")
    if args.inventory is None and (not args.v8 or not deps["OBJECT"].fullmatch(args.v8_revision or "")):
        parser.error("Expected a V8 Git root and full lowercase commit ID.")
    if args.inventory is not None and (args.v8 is not None or args.v8_revision is not None or not args.symbol):
        parser.error("Inventory mode requires a symbol and no explicit V8 root or revision.")
    result = {"status": "unknown", "chromiumCommit": args.revision, "v8Commit": args.v8_revision}
    try:
        if args.symbol is not None and args.symbol != WITNESS:
            raise Unresolved("unsupported-v8-symbol")
        trace(args, result)
    except Unresolved as exc:
        result["reason"] = str(exc)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
