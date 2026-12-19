# Source-grounded development examples for #31

This offline pilot turns one hand-reviewed family of source facts (etcd server's
declared requirements for Raft and bbolt) into EN/ES questions. It does not learn,
modify the MCP catalog or predict runtime calls. The relevant graph is a curated
two-edge slice; a reverse-path negative means "not observed in this slice."
The ambiguous questions use an unbound referent in that same two-target context.

Provide local Git checkouts named `etcd`, `raft`, and `bbolt` under one directory.
Use the pinned commits and destination release tags in [etcd.json](etcd.json).

```sh
node scripts/ask-examples/generate.mjs --clones /path/to/checkouts --out /tmp/dev-cases.json
INFRA_ASK_EXAMPLE_CLONES=/path/to/checkouts node --test scripts/ask-examples/generate.test.mjs
```

The command does not read working tree content, fetch, run target code or
overwrite its output. It checks committed Git blobs, exact Go requirement lines,
the destination module names and their release tags. A separate restricted
grammar checks whether each wording represents its intended query. Tests
deliberately change a direction, citation, version, label and split.
No LLM grades the answers and the production implementation does not assign
the expected labels. The replay is a contract check, not a measurement of
language coverage. The 16 variants are **one development family**, not 16
independent examples or a holdout.

B5 diagnostic: all six formerly grounded one-hop responses lost by the role filter
were withheld as `unclear_role` (three incoming and three outgoing). This pilot
does not repair or regrade B5. Don't tune on its former fresh set and then call
that set held out. Freeze unseen repository/relationship families separately
before testing a broader routing policy. Keep the production experiment opt-in.
