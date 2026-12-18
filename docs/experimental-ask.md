# Experimental snapshot questions

The default MCP catalog is unchanged. Pass the **host-side** switch
`--experimental-ask` to opt in; this does not grant repository access.
The experiment runs no model and reads only the selected saved snapshot.
This is not the general-purpose researcher studied in issue #31.

```sh
node infra-lens/bin/infra-lens.mjs ask --spec snapshot.json --question "path from api to db"
node infra-lens/bin/infra-lens.mjs mcp --spec snapshot.json --experimental-ask
node infra-lens/bin/infra-lens.mjs materialize --spec snapshot.json --out mcpfs --experimental-ask
```

Use exact case-sensitive IDs in one of these templates. In the organization
view produced by `scan-org`, you can also use the full canonical repository
name, such as `path from caddyserver/caddy to spf13/pflag`. Bare repository
names and arbitrary display labels are not aliases. Plans and citations still
use the resolved snapshot IDs.

| English | Spanish |
| --- | --- |
| `path from api to db` or `shortest path from api to db` | `ruta de api a db` |
| `who owns api` | `quién es dueño de api` |
| `severity of finding F1` | `severidad del hallazgo F1` |
| `what directly depends on db` | `qué depende directamente de db` |
| `what does api directly depend on` | `de qué depende directamente api` |

Single question only. Select the snapshot view with `env` (CLI `--env`);
the question text does not select or override it. Case-insensitive templates
and question marks are accepted. Arbitrary paraphrases, measured telemetry,
and hypothetical changes decline rather than select a plausible query.

The response contains a deterministic plan, typed rows and snapshot citations.
A positive path follows the arrows; a verified disconnected view reports
`no-path-observed`, not “this dependency cannot exist.” Incoming neighbors
point into the named node; outgoing neighbors point away. Neither query returns
transitive rows, and the response keeps inference labels and provenance. An
unknown node, missing owner, invalid scope, oversize graph, or bounded query
without eligible evidence cannot establish a fact. Source arrows do not prove
a configured build or runtime execution.

The fixed acceptance suite is a contract test, not an estimate of language
coverage or safety on free-form traffic. The B5 experiment remains disabled:
its role check discarded six of nineteen grounded successes despite removing
eight unsupported claims. This opt-in tool does not promote that experiment or
change the baseline.


An [offline replay on independently pinned public repositories](../scripts/ask-holdout/README.md)
checks the supported templates, exact source evidence and CLI/MCP parity.
Its result does not establish coverage for arbitrary wording.
