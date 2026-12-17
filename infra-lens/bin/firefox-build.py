#!/usr/bin/env python3
"""Read a bounded slice of a pinned Firefox tree; never execute moz.build."""
import argparse
import ast
import hashlib
import json
import os
import posixpath
import re
import subprocess
import sys

COMMIT = re.compile(r"(?:[a-f0-9]{40}|[a-f0-9]{64})\Z")
PATH = re.compile(r"[A-Za-z0-9_.+@-]+(?:/[A-Za-z0-9_.+@-]+)*\Z")
VENDOR = "third_party/libwebrtc/README.mozilla.last-vendor"
LIMIT = 512 * 1024
MEDIA = "dom/media/moz.build"
WEBRTC = "dom/media/webrtc/moz.build"
LIBWEBRTC = "third_party/libwebrtc/moz.build"
ADAPTATION = "third_party/libwebrtc/api/adaptation/resource_adaptation_api_gn/moz.build"
WEBRTC_PAIRS = (
    (MEDIA, WEBRTC),
    (MEDIA, LIBWEBRTC),
    (WEBRTC, "dom/media/webrtc/third_party_build/webrtc.mozbuild"),
    (LIBWEBRTC, ADAPTATION),
    (ADAPTATION, "third_party/libwebrtc/api/adaptation/resource.cc"),
)
GENERATED_MARKER = "This moz.build was AUTOMATICALLY GENERATED from a GN config,"


def safe_path(value):
    return PATH.fullmatch(value) and not any(
        part.lower() in (".", "..", ".git") for part in value.split("/")
    )


def git(root, *args):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(GIT_NO_LAZY_FETCH="1", GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0",
               GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    return subprocess.run(
        ["git", "--no-replace-objects", "--literal-pathspecs", "-c", "core.fsmonitor=false",
         "-C", root, *args], env=env, stdin=subprocess.DEVNULL,
        capture_output=True, timeout=15, check=True,
    ).stdout


def blob(root, revision, path, read=True):
    data = git(root, "ls-tree", "-z", revision, "--", path)
    if not data:
        return None
    match = re.fullmatch(rb"100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0", data)
    if not match or match[2] != path.encode("ascii"):
        raise ValueError("Expected a tracked, regular Git blob at " + path)
    digest = match[1].decode("ascii")
    if not read:
        return digest
    if int(git(root, "cat-file", "-s", digest)) > LIMIT:
        raise ValueError("Source blob exceeds reader limit")
    return digest, git(root, "cat-file", "blob", digest).decode("utf-8")


def resolve_path(file, target):
    stripped = target.removeprefix("/")
    if not safe_path(stripped):
        return None
    return stripped if target.startswith("/") else posixpath.join(posixpath.dirname(file), stripped)


def declarations(source, file, graph=False):
    module = ast.parse(source, filename=file)
    top = {id(node) for node in module.body}
    parents = {id(child): node for node in ast.walk(module) for child in ast.iter_child_nodes(node)}
    for node in ast.walk(module):
        candidates = []
        if (isinstance(node, ast.Expr) and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Name) and node.value.func.id == "include"):
            call = node.value
            dest = call.args[0] if len(call.args) == 1 and not call.keywords else None
            candidates.append(("include", dest))
        elif (isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name)
              and isinstance(node.op, ast.Add)):
            items = node.value.elts if isinstance(node.value, ast.List) else [None]
            kind = {"DIRS": "directory"}
            if graph:
                kind.update(LOCAL_INCLUDES="header-search", UNIFIED_SOURCES="source")
            if node.target.id in kind:
                candidates.extend((kind[node.target.id], item) for item in items)
        ancestor = parents.get(id(node))
        guards = []
        while candidates and ancestor is not None:
            if isinstance(ancestor, ast.If):
                guards.append(ancestor.lineno)
            ancestor = parents.get(id(ancestor))
        for kind, item in candidates:
            target = (resolve_path(file, item.value) if isinstance(item, ast.Constant)
                      and isinstance(item.value, str) else None)
            if target and kind in ("directory", "header-search"):
                target += "/moz.build"
            if target and kind != "source" and not build_file(target):
                target = None
            yield {"kind": kind, "line": item.lineno if item is not None else node.lineno,
                   "target": target, "context": "top_level" if id(node) in top else "unknown",
                   "guardLines": guards[::-1], "status": "declared" if target else "unresolved"}


def build_file(path):
    return posixpath.basename(path) == "moz.build" or path.endswith(".mozbuild")


def call_witness(root, revision):
    # Reviewed, deliberately bounded C++ witness. The entire source/build
    # blobs must match, not just a token or a line. This is not a C++ parser.
    media = "dom/media/webrtc/"
    vendor = "third_party/libwebrtc/"
    texts = (
        (WEBRTC, "dc450de8e11cd3ae7ede71a6c5733533cf2ea00b", {
            "condition": (80, 'if CONFIG["MOZ_WEBRTC_SIGNALING"]:'),
            "callerDir": (85, '"libwebrtcglue",'),
            "vendorDir": (89, '"/third_party/libwebrtc",'),
            "headerOnlyGuard": (47, 'if CONFIG["MOZ_WEBRTC"]:'),
            "headerOnly": (77, '"/third_party/libwebrtc",'),
        }),
        (media + "libwebrtcglue/moz.build", "7f486f9b58737b17b72a525c7f454bf891d0245a",
         {"callerSource": (30, '"WebrtcCallWrapper.cpp",')}),
        (media + "libwebrtcglue/WebrtcCallWrapper.cpp", "7f781f591e2574a0b48915c72c235ede2f8247d3",
         {"include": (5, '#include "WebrtcCallWrapper.h"'), "call": (34, "webrtc::Call::Create(")}),
        (media + "libwebrtcglue/WebrtcCallWrapper.h", "261062a05eb87e9af7452bf31c41515749ac1ac4",
         {"headerInclude": (17, '#include "call/call.h"')}),
        (LIBWEBRTC, "3b168273315513634cd570dd02dd6113514f1273",
         {"vendorTarget": (159, '"/third_party/libwebrtc/call/call_gn",')}),
        (vendor + "call/call_gn/moz.build", "2e3d04ba9d0abb961e9b7917ea5ec038fc9176c5",
         {"vendorSource": (39, '"/third_party/libwebrtc/call/call.cc",')}),
        (vendor + "call/call.h", "258e0e0460cbd06b87dcfb8eefd4399637d2760e",
         {"declaration": (74, "static std::unique_ptr<Call> Create(CallConfig config);")}),
        (vendor + "call/call.cc", "92b5a76173794bde9ba712503acdcb4ef519ded7",
         {"definition": (445, "std::unique_ptr<Call> Call::Create(CallConfig config) {")}),
    )
    proof = {}
    for file, expected, sites in texts:
        try:
            actual = blob(root, revision, file)
        except (ValueError, UnicodeError, subprocess.SubprocessError):
            actual = None
        if actual is None or actual[0] != expected:
            return {"status": "unknown", "reason": "reviewed-blob-unavailable-or-different", "file": file}
        data = actual[1].encode("utf-8")
        if hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest() != expected:
            return {"status": "unknown", "reason": "blob-content-mismatch", "file": file}
        lines = actual[1].split("\n")
        for key, (line, literal) in sites.items():
            if line > len(lines) or literal not in lines[line - 1]:
                return {"status": "unknown", "reason": "reviewed-anchor-mismatch", "file": file}
            proof[key] = {"file": file, "line": line, "blob": expected}
    return {"status": "source-witness", "revision": revision, "symbol": "webrtc::Call::Create",
            "activation": "unknown", "guard": "MOZ_WEBRTC_SIGNALING", "sites": proof}


def vendor_graph(root, revision, pairs, with_call=False):
    records = {}
    tables = {}
    matches = []
    gaps = []

    def read(path):
        if path not in records:
            found = blob(root, revision, path)
            if found is None:
                records[path] = None
            else:
                digest, source = found
                marker = next((i for i, line in enumerate(source.splitlines()[:12], 1)
                               if line.strip().startswith("### " + GENERATED_MARKER)), None)
                records[path] = ({"file": path, "blob": digest, "buildFile": build_file(path),
                                  "generatedLine": marker if build_file(path) else None}, source)
        return records[path]

    for path, target in pairs:
        record = read(path)
        if record is None:
            gaps.append({"file": path, "target": target, "reason": "source-missing"})
            continue
        if path not in tables:
            tables[path] = list(declarations(record[1], path, graph=True))
        found = [row for row in tables[path] if row["target"] == target]
        if len(found) > 16:
            gaps.append({"file": path, "target": target, "reason": "declaration-limit"})
            continue
        if not found:
            gaps.append({"file": path, "target": target, "reason": "no-matching-literal"})
            continue
        destination = read(target)
        for row in found:
            matches.append({**row, "file": path, "blob": record[0]["blob"],
                            "targetBlob": destination[0]["blob"] if destination else None,
                            "status": "target_unavailable" if not destination else row["status"]})
    return {"revision": revision,
            "files": [value[0] for value in records.values() if value],
            "declarations": matches, "gaps": gaps,
            "mozWebrtcVendoring": vendoring(root, revision),
            **({"sourceWitness": call_witness(root, revision)} if with_call else {})}


def vendoring(root, revision):
    found = blob(root, revision, VENDOR)
    if not found:
        return {"status": "unresolved", "reason": "metadata_missing"}
    digest, text = found
    lines = text.splitlines()
    markers = [i for i, line in enumerate(lines) if line in (
        "# base of lastest vendoring", "# base of latest vendoring")]
    if len(markers) != 1 or markers[0] + 2 != len(lines):
        return {"status": "unresolved", "reason": "unsupported_metadata"}
    index = markers[0] + 1
    value = lines[index]
    if not re.fullmatch(r"[a-f0-9]{7,64}", value):
        return {"status": "unresolved", "reason": "unsupported_metadata"}
    return {"status": "reported_base", "base": value, "abbreviated": not bool(COMMIT.fullmatch(value)),
            "file": VENDOR, "line": index + 1, "blob": digest}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("root", help="local Git checkout root")
    ap.add_argument("--revision", required=True, help="full immutable Git commit")
    ap.add_argument("--file", help="tracked moz.build or .mozbuild file")
    ap.add_argument("--graph", action="store_true", help="emit the focused graph evidence records")
    ap.add_argument("--target", help="only report/verify the named repository-relative target file")
    args = ap.parse_args()
    try:
        revision = args.revision
        if not COMMIT.fullmatch(revision):
            raise ValueError("Pass a full Git commit ID")
        if git(args.root, "rev-parse", "--is-inside-work-tree", "--show-prefix") != b"true\n\n":
            raise ValueError("Pass the Git checkout root")
        if git(args.root, "rev-parse", "--verify", revision + "^{commit}").strip().decode() != revision:
            raise ValueError("Revision must identify the exact commit")
        if args.graph and not args.file and not args.target:
            print(json.dumps(vendor_graph(args.root, revision, WEBRTC_PAIRS, with_call=True)))
            return 0
        if not args.file or not safe_path(args.file) or not build_file(args.file) or (
            args.target is not None and not safe_path(args.target)
        ):
            raise ValueError("Pass safe repository-relative moz.build paths")
        if args.graph:
            if not args.target:
                raise ValueError("Pass --file and --target together with --graph")
            print(json.dumps(vendor_graph(args.root, revision, [(args.file, args.target)])))
            return 0
        found = blob(args.root, revision, args.file)
        if not found:
            raise ValueError("Source is missing at the requested commit")
        digest, source = found
        rows = list(declarations(source, args.file))
        unresolved = sum(row["status"] == "unresolved" for row in rows)
        if args.target:
            rows = [row for row in rows if row["target"] == args.target]
            for row in rows:
                destination = blob(args.root, revision, args.target, read=False)
                row["targetBlob"] = destination
                if destination is None:
                    row["status"] = "target_unavailable"
        print(json.dumps({"schemaVersion": 1, "revision": revision, "file": args.file, "blob": digest,
                          "declarations": rows[:1000], "matched": len(rows), "unresolvedExpressions": unresolved,
                          "mozWebrtcVendoring": vendoring(args.root, revision),
                          "limits": ["Literal include and DIRS += [] only; no Python evaluation.",
                                     "Context is lexical, not build activation. Missing matches prove no absence.",
                                     "The vendoring base is metadata, not the exact patched source tree."]}, indent=2))
    except (ValueError, SyntaxError, UnicodeError, OSError, RecursionError, subprocess.SubprocessError) as exc:
        # SyntaxError may include arbitrary source code; keep the message bounded.
        if not isinstance(exc, ValueError) or isinstance(exc, UnicodeError):
            exc = "Pinned source not readable or parseable within the reader's limits"
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
