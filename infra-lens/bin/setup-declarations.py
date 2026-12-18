"""Extract bounded static setuptools declaration witnesses from stdin. Never run the source."""
import ast
import json
import re
import sys

MAX_BYTES = 64 * 1024
table_code = r'deps = {b: a for a, b in (re.findall(r"^(([^!=<>~ ]+)(?:[!=<>~ ].*)?$)", x)[0] for x in _deps)}'
helper_code = "def deps_list(*pkgs):\n    return [deps[pkg] for pkg in pkgs]"
table_recipe = ast.parse(table_code).body[0]
helper_recipe = ast.parse(helper_code).body[0]
extras_init = ast.parse("extras = {}").body[0]
guard = ast.parse('__name__ == "__main__"', mode="eval").body


def same(left, right):
    return ast.dump(left) == ast.dump(right)


def is_name(node, name):
    return isinstance(node, ast.Name) and node.id == name


def string(node):
    return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None


def literal(node, rows):
    value = string(node)
    if not value or node.lineno != node.end_lineno:
        return None
    # Require one verbatim quoted token, not computed or concatenated strings.
    piece = rows[node.lineno - 1].encode()[node.col_offset:node.end_col_offset].decode()
    if piece not in ('"' + value + '"', "'" + value + "'") or "\\" in value:
        return None
    return value


def collect(tree, rows):
    nodes = list(ast.walk(tree))
    if len(nodes) > 12000:
        return []
    top = tree.body
    imports = [(n, a) for n in nodes if isinstance(n, (ast.Import, ast.ImportFrom))
               for a in n.names if (a.asname or a.name.split(".")[0]) == "setup"]
    if len(imports) != 1:
        return []
    imported, alias = imports[0]
    if (imported not in top or not isinstance(imported, ast.ImportFrom) or imported.module != "setuptools"
            or imported.level != 0 or alias.name != "setup" or alias.asname is not None):
        return []
    if any((is_name(n, "setup") and isinstance(n.ctx, (ast.Store, ast.Del))) or
           (isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and n.name == "setup")
           for n in nodes):
        return []

    candidates = top + [row for n in top if isinstance(n, ast.If) and same(n.test, guard) for row in n.body]
    calls = [n.value for n in candidates if isinstance(n, ast.Expr) and isinstance(n.value, ast.Call)
             and is_name(n.value.func, "setup")]
    if len(calls) != 1 or any(k.arg is None for k in calls[0].keywords):
        return []
    call = calls[0]
    output = []

    def emit(node, scope):
        value = literal(node, rows)
        if value:
            output.append({"requirement": value, "line": node.lineno, "scope": scope})

    def sequence(node, scope):
        if isinstance(node, (ast.List, ast.Tuple)) and all(literal(x, rows) for x in node.elts):
            for item in node.elts:
                emit(item, scope)

    args = {k.arg: k.value for k in call.keywords}
    if len(args) != len(call.keywords):
        return []
    sequence(args.get("install_requires"), "setup.install_requires")
    extras = args.get("extras_require")
    if isinstance(extras, ast.Dict):
        keys = [string(k) for k in extras.keys]
        if all(keys) and len(set(keys)) == len(keys):
            for key, values in zip(keys, extras.values):
                sequence(values, "setup.extras_require." + key)
        return output

    # Narrow lookup-list form. Prove the recognized wiring structurally;
    # do not interpret arbitrary comprehensions, function calls or conditions.
    if not is_name(extras, "extras"):
        return output
    if not any(same(n, table_recipe) for n in top):
        return output
    helpers = [n for n in nodes if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
               and n.name == "deps_list"]
    if len(helpers) != 1 or helpers[0] not in top or not same(helpers[0], helper_recipe):
        return output
    for name in ("_deps", "deps", "extras", "deps_list", "re"):
        count = sum(is_name(n, name) and isinstance(n.ctx, (ast.Store, ast.Del)) for n in nodes)
        if count != (0 if name in ("deps_list", "re") else 1):
            return output
    if not any(same(n, extras_init) for n in top):
        return output
    # The lookup list must not escape to an unknown consumer or be mutated
    # before its one recognized read. Reject explicit changes to the table.
    if sum(is_name(n, "_deps") and isinstance(n.ctx, ast.Load) for n in nodes) != 1:
        return output
    if any(
        (isinstance(n, ast.Subscript) and is_name(n.value, "deps") and isinstance(n.ctx, (ast.Store, ast.Del)))
        or (isinstance(n, ast.Attribute) and (is_name(n.value, "deps") or is_name(n.value, "extras")) and n.attr not in ("items", "keys", "values", "get"))
        for n in nodes
    ):
        return output
    tables = [n for n in top if isinstance(n, ast.Assign) and len(n.targets) == 1 and
              is_name(n.targets[0], "_deps") and isinstance(n.value, ast.List)]
    if len(tables) != 1:
        return output
    table = {}
    for node in tables[0].value.elts:
        text = literal(node, rows)
        name = re.match(r"^[A-Za-z0-9][\w.-]*", text or "")
        if not name or name[0] in table:
            return output
        table[name[0]] = node
    writes = [n for n in nodes if isinstance(n, ast.Subscript) and is_name(n.value, "extras")
              and isinstance(n.ctx, (ast.Store, ast.Del))]
    for n in top:
        if not isinstance(n, ast.Assign) or len(n.targets) != 1 or n.targets[0] not in writes:
            continue
        key, value = string(n.targets[0].slice), n.value
        if not key or sum(string(w.slice) == key for w in writes) != 1 or any(string(w.slice) is None for w in writes):
            continue
        if not isinstance(value, ast.Call) or not is_name(value.func, "deps_list") or value.keywords:
            continue
        names = [literal(arg, rows) for arg in value.args]
        if all(name in table for name in names):
            for name in names:
                emit(table[name], "setup.extras_require." + key)
    return output


def main():
    data = sys.stdin.buffer.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        return []
    try:
        source = data.decode("utf-8")
        return collect(ast.parse(source), source.splitlines())
    except (SyntaxError, ValueError, RecursionError, UnicodeError):
        return []


if __name__ == "__main__":
    print(json.dumps(main()))
