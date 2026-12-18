# Scanning several repositories

Supply a host-authorized inventory, with one checkout per canonical repository.
The input names the repository identities; directory names do not.

```json
{
  "version": 1,
  "organization": "Backend platform",
  "repositories": [
    { "repo": "example/service", "checkout": "./service" },
    { "repo": "example/library", "checkout": "./library" }
  ]
}
```

Relative checkouts are resolved from the inventory file. A checkout must be a
local Git working-tree root; optionally add `revision` with the full commit SHA
that the analyzed files must match. The tool does not fetch missing checkouts,
run builds, or install dependencies.

```sh
infra-lens scan-org --inventory repos.json --out org.json
infra-lens build-ui --spec org.json --out org.html
infra-lens export-mermaid --spec org.json --out org.mmd
```

The Studio topology and Mermaid diagram show joined repository identities.
The Studio evidence section and `org` in the JSON also report unscanned
destinations, unresolved declarations, and failed scans. An exact joined
identity is case-insensitive; fork/upstream metadata does not join the fork to
the upstream. Sites retain the declaring repository's commit and source line.
A destination checkout does not prove the resolver selected its revision, nor
does a declaration prove a build or runtime relationship.

The output includes the supplied checkout paths. Use relative paths or keep the
report private if the paths are sensitive.

An otherwise unresolved Go `require` can join to a unique local publisher
that declares the exact module name in its pinned root `go.mod`. The edge
keeps the consumer citation and adds the publisher file, line, blob and
commit. Direct source identities and operator mappings take priority. Missing
or ambiguous publishers remain unresolved. Static root npm `package.json` names (excluding private packages), Cargo
`[package]` names, and Python `pyproject.toml` `[project]` names also
participate, within their own ecosystem. Python names use normalized
case and separators. This does not infer registry ownership, released
versions, nested publishers, Cargo package aliases, or dynamic setup.py metadata.
