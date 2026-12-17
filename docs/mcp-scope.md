# What agents can ask Infra Lens

Decision for [#29](https://github.com/th3nolo/infra-lens/issues/29) · December 15, 2026

Infra Lens computes answers from a portable architecture spec. The client handles the conversation. An answer should identify its source, label any inference and say when the snapshot lacks the requested information.

The first release in this sequence improved scan evidence and large reports. Finding explanations, impact citations and path queries now use the saved snapshot. **Later** means the use case still needs evidence or data. **Out** describes a product boundary.

| Capability | Decision | What the user can rely on |
| --- | --- | --- |
| [Explain a finding](https://github.com/th3nolo/infra-lens/issues/30) | Implemented | [CLI and MCP](../infra-lens/README.md#explain-a-finding) explain the recorded rule, scope, location and revision. Capturing literal source requires an explicit scan option. |
| [Plain-language router](https://github.com/th3nolo/infra-lens/issues/31) | Later | First measure the questions that existing MCP clients miss when they can call the graph tools directly. A second parser would introduce another vocabulary and ambiguity. |
| [Citations for impact analysis](https://github.com/th3nolo/infra-lens/issues/32) | Implemented | [Each hop](../infra-lens/README.md#trace-impact-with-evidence) quotes a saved declaration or explains the inference. Nodes without observed dependents are marked separately. Reachability in a model cannot establish a production outage. |
| [Path between components](https://github.com/th3nolo/infra-lens/issues/33) | Implemented | [Trace a directed route](../infra-lens/README.md#find-a-directed-path) in one view. Each hop carries evidence or an explicit inference. Results distinguish disconnection, different views and incomplete searches. |
| [Read-only snapshot mode](https://github.com/th3nolo/infra-lens/issues/34) | Implemented | [Review a snapshot offline](../infra-lens/README.md#review-a-snapshot-offline) with 19 tools. Scans and history require explicit host permission. |
| Compare snapshots | Later | Stabilize identities and revision metadata before exposing comparisons beyond the existing environment and scan history tools. |
| Look up ownership | Later | Impact results include recorded contacts. A separate directory lookup still needs a reliable data source. A directory name alone cannot identify an on-call team. |
| Review a reliability pillar | Later | Define the rubric and how missing evidence affects each answer before presenting a verdict. |
| Estimate the cost of a change | Later | Require dated prices and workload assumptions. A scanned topology alone cannot establish a bill. |
| Built-in chat | Out | Clients already handle conversation, model selection and credentials. Embedding a chat client adds a second interface to maintain. |
| Agent that opens pull requests | Out | Publishing changes requires write access and user approval. Keep that authority with the client and its repository workflow. |

The [research backlog](https://github.com/th3nolo/infra-lens/issues?q=is%3Aissue%20is%3Aopen%20label%3Aresearch-backlog) tracks the plain-language router and the [finding ranking experiment](https://github.com/th3nolo/infra-lens/issues/37). Both need comparative evidence before implementation.

## Sequence and limits

1. Verify configured controls ([#23](https://github.com/th3nolo/infra-lens/issues/23)), remove declaration-only noise and agree on defensible severity rules ([#26](https://github.com/th3nolo/infra-lens/issues/26)). Judge severity rules against labeled examples and document their limits. The [native priority rules](../infra-lens/README.md#reading-a-scan) apply to review prompts. Deployment decisions remain separate.
2. Define the evidence format before adding explanations or graph queries. Preserve file and line references. Require explicit opt-in before embedding source lines or surrounding context. Mark missing revision information, and let older specs answer only from fields they have.
3. Add explanations, impact citations and paths in that order. Keep the tools deterministic and local. Test declared and inferred edges, cycles, disconnected components and incomplete snapshots.
4. Verify a read-only server with no checkout, no history directory and no network. The server must refuse repository and state access in that mode. The portable artifact is the JSON spec. Compressing Studio in [#28](https://github.com/th3nolo/infra-lens/issues/28) improves viewing and leaves the JSON contract separate.

See the [CLI and MCP guide](../infra-lens/README.md) for the commands available today.
