#!/usr/bin/env python3
"""Read a pinned Git declaration from Chromium's root DEPS; never evaluate it."""

import argparse
import ast
import json
import os
import re
import subprocess

OBJECT = re.compile(r"(?:[a-f0-9]{40}|[a-f0-9]{64})\Z")
MOUNT = re.compile(r"src/(?:[\w.+-]+/)*[\w.+-]+\Z", re.ASCII)
PIN = re.compile(r"(https://[A-Za-z0-9.-]+/[A-Za-z0-9_./+~-]+)@([a-f0-9]{40})\Z")
MAX_BYTES = 1024 * 1024
MAX_NODES = 50_000


class Unresolved(ValueError):
    pass


def assignments(source):
    try:
        tree = ast.parse(source.decode("utf-8"), filename="DEPS")
    except (SyntaxError, UnicodeError, RecursionError):
        raise Unresolved("invalid-or-unsupported-syntax") from None
    values = {}
    for stmt in tree.body:
        if (not isinstance(stmt, ast.Assign) or len(stmt.targets) != 1
                or not isinstance(stmt.targets[0], ast.Name)):
            raise Unresolved("non-declarative-statement")
        key = stmt.targets[0].id
        if key in values or key in ("Var", "Str"):
            raise Unresolved("reassignment-or-helper-shadowing")
        values[key] = stmt.value
    for n, node in enumerate(ast.walk(tree)):
        if n >= MAX_NODES:
            raise Unresolved("ast-budget-exceeded")
        if isinstance(node, ast.Call):
            if (not isinstance(node.func, ast.Name) or node.func.id not in ("Var", "Str")
                    or node.keywords or len(node.args) != 1 or not isinstance(node.args[0], ast.Constant)):
                raise Unresolved("unsupported-call")
        elif isinstance(node, ast.Dict) and None in node.keys:
            raise Unresolved("dictionary-unpacking")
        elif not isinstance(node, (ast.Module, ast.Assign, ast.Name, ast.Store, ast.Load,
                                   ast.Constant, ast.List, ast.Tuple, ast.Dict, ast.BinOp, ast.Add)):
            raise Unresolved("unsupported-expression")
    return values


def literal_dict(node):
    if not isinstance(node, ast.Dict):
        raise Unresolved("expected-literal-dictionary")
    result = {}
    for key, val in zip(node.keys, node.values):
        if not isinstance(key, ast.Constant) or not isinstance(key.value, str) or key.value in result:
            raise Unresolved("nonliteral-or-duplicate-key")
        result[key.value] = (key, val)
    return result


def pinned_expression(node, variables, evidence):
    # Walk left-associated concatenation without recursion. No Python evaluation.
    pending, parts = [node], []
    while pending:
        part = pending.pop()
        if isinstance(part, ast.BinOp) and isinstance(part.op, ast.Add):
            pending.extend([part.right, part.left])
        elif isinstance(part, ast.Constant) and isinstance(part.value, str):
            parts.append(part.value)
        elif isinstance(part, ast.Call) and part.func.id == "Var":
            key = part.args[0].value
            if not isinstance(key, str) or key not in variables:
                raise Unresolved("unknown-variable")
            var_key, val = variables[key]
            if not isinstance(val, ast.Constant) or not isinstance(val.value, str):
                raise Unresolved("nonliteral-variable")
            evidence[key] = var_key.lineno
            parts.append(val.value)
        else:
            raise Unresolved("unsupported-pin-expression")
        if len(parts) + len(pending) > 32:
            raise Unresolved("expression-budget-exceeded")
    return "".join(parts)


def classify(source, mount):
    if len(source) > MAX_BYTES:
        raise Unresolved("source-budget-exceeded")
    bindings = assignments(source)
    if "deps_os" in bindings:
        raise Unresolved("platform-overrides-present")
    deps = literal_dict(bindings.get("deps"))
    if mount not in deps:
        raise Unresolved("mount-not-in-literal-deps")
    key, val = deps[mount]
    if isinstance(val, ast.Dict):
        record = literal_dict(val)
        if "condition" in record:
            raise Unresolved("conditional-mount")
        if set(record) not in ({"url"}, {"url", "dep_type"}):
            raise Unresolved("unsupported-dependency-record")
        dep_type = record.get("dep_type", (None, ast.Constant("git")))[1]
        if not isinstance(dep_type, ast.Constant) or dep_type.value != "git":
            raise Unresolved("nongit-dependency")
        val = record["url"][1]
    variables = {}
    if "vars" in bindings:
        if bindings["vars"].lineno >= bindings["deps"].lineno:
            raise Unresolved("vars-after-deps")
        variables = literal_dict(bindings["vars"])
    refs = {}
    pinned = PIN.fullmatch(pinned_expression(val, variables, refs))
    if not pinned:
        raise Unresolved("not-an-exact-https-commit-pin")
    url, revision = pinned.groups()
    return {"kind": "declared-source-pin", "repositoryUrl": url, "sourceCommit": revision,
            "mountLine": key.lineno, "expressionLine": val.lineno,
            "variableLines": refs}


def git_read(root, *args):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="", GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0",
               GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    try:
        return subprocess.check_output(
            ["git", "--no-replace-objects", "-c", "core.fsmonitor=false",
             "-C", root, *args], env=env, stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=10)
    except (subprocess.SubprocessError, OSError):
        raise Unresolved("git-metadata-or-blob-unavailable") from None


def read_git(root, revision, path="DEPS"):
    def git(*args):
        return git_read(root, *args)

    if git("rev-parse", "--show-prefix").strip():
        raise Unresolved("expected-git-root")
    if git("rev-parse", "--verify", revision + "^{commit}").decode().strip() != revision:
        raise Unresolved("not-a-commit")
    entry = git("ls-tree", "-z", revision, "--", path)
    row = re.fullmatch(rb"(?:100644|100755) blob ([a-f0-9]+)\t" + re.escape(path.encode()) + rb"\x00", entry)
    if not row:
        raise Unresolved("missing-or-nonregular-deps" if path == "DEPS" else "missing-or-nonregular-blob")
    blob = row[1].decode()
    if not OBJECT.fullmatch(blob):
        raise Unresolved("invalid-blob")
    size_bytes = git("cat-file", "-s", blob)
    try:
        size = int(size_bytes)
    except ValueError:
        raise Unresolved("invalid-blob-size") from None
    if not 0 <= size <= MAX_BYTES:
        raise Unresolved("source-budget-exceeded")
    source = git("cat-file", "blob", blob)
    if len(source) != size:
        raise Unresolved("incomplete-blob")
    return blob, source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", help="local Git root, including a bare object store")
    parser.add_argument("--revision", required=True, help="full consuming Git commit")
    parser.add_argument("--mount", required=True, help="exact src/... mount path")
    args = parser.parse_args()
    if not OBJECT.fullmatch(args.revision):
        parser.error("--revision must be a full lowercase Git object ID")
    if not MOUNT.fullmatch(args.mount) or any(p in (".", "..") for p in args.mount.split("/")):
        parser.error("--mount must be a literal safe src/... path")
    receipt = {"schemaVersion": 1, "consumerCommit": args.revision,
               "file": "DEPS", "mount": args.mount, "status": "unknown"}
    try:
        receipt["blob"], source = read_git(args.repo, args.revision)
        receipt.update(classify(source, args.mount), status="declared")
    except Unresolved as failure:
        receipt["reason"] = str(failure)
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
