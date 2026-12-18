# Independent replay for `infra_ask`

This holdout checks the **existing fixed English/Spanish templates**, not general language understanding. The cases and expected positions were frozen from pinned upstream Git manifests before replaying Infra Lens `404dc6cb85e68ca74d316294387b3c0ab6f21e46`; none was generated from the graph. The first run passed 20/24: four Zap cases found the right relationship but pointed to a benchmark module's Multierr declaration instead of the root declaration. Keep that original score separate: Zap is now a regression used to improve representative evidence selection, not a fresh evaluation. The three families differ from the earlier etcd and Caddy query-development examples. Translations and mirrored directions are paired checks, not independent observations.

| Family | Static evidence | Key check |
| --- | --- | --- |
| npm | [Express declares Router](https://github.com/expressjs/express/blob/cd7d4397c398a3f3ecadeaf9ef6ac1377bd414c4/package.json#L56); [Router declares path-to-regexp](https://github.com/pillarjs/router/blob/e6d6b609fc355e558174ccd5b1db646f739fe88c/package.json#L16) | Two-hop path; direct queries do not return transitive dependencies. |
| Go | [Zap declares Multierr](https://github.com/uber-go/zap/blob/fcf8ee58669e358bbd6460bef5c2ee7a53c0803a/go.mod#L8) | Full repository name joins a non-GitHub Go module identity. |
| Python | [HTTPX declares HTTP Core](https://github.com/encode/httpx/blob/26d48e0634e6ee9cdc0533996db289ce4b430177/pyproject.toml#L32) | A PEP 621 dependency is directional and carries exact source evidence. |

Prepare public local Git checkouts named `OWNER__REPO` under one cache directory, at the commits in [cases.json](cases.json). Tags in that file are just fetch conveniences; the checker requires exact commit and manifest blob IDs. Then from the Infra Lens checkout:

```sh
node scripts/ask-holdout/check.mjs /absolute/path/to/checkout-cache
```

The checker itself is offline: no package installs, model, external requests, or workflow changes. It scans without a dependency map, reads reviewed manifests separately from Git, compares CLI and read-only opted-in MCP answers, verifies direction, source evidence, and graph citation IDs, and fails on any mismatch. Its 24 cases include supported paths and direct-neighbor requests, bounded reverse paths, unknown nodes, absent owner evidence, and rejected unsupported phrasing. Existing no-network unit tests cover the opt-in catalog, materialized wrappers, declared ownership, missing runtime telemetry, and preservation of inference markers.

An independent follow-up family is defined in [fresh.json](fresh.json). Run the same checker with the fixture as a second argument. [Testcontainers' root declaration](https://github.com/testcontainers/testcontainers-go/blob/add4ac3f019b773ae08c1af05f57554ba6819430/go.mod#L18) and [its Postgres module's declaration](https://github.com/testcontainers/testcontainers-go/blob/add4ac3f019b773ae08c1af05f57554ba6819430/modules/postgres/go.mod#L10) reference the same library. The representative witness should prefer the root declaration; nested declarations remain available in the ledger.

The replay checks **static declarations in the scanned snapshots**. It does not check installed versions, production behavior, unrestricted language, or B5. The deterministically supported subset remains opt-in. The broader learnable-routing experiment in #119 and the B5 promotion decision are separate.

After selecting the root witness, the unchanged set passed **24/24**. The separately frozen Testcontainers follow-up passed **8/8**, including independent Git verification of both the root and the nested ledger sites. The checkout still does not prove which version was installed or executed.
