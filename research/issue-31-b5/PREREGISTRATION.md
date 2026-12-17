# Infra Lens #31 · B5 · Can the interpreter establish the named service's role?

Preregistered 2026-12-17 UTC before writing new questions, making predictions or replaying the development set. Base Git commit for all arms **cf0af04e4c03ab1c78a40567e33c7c198a93a566** in th3nolo/infra-lens. Research branch research/31-b5-one-hop-roles. The commit adding this file is the registration timestamp. Record the exact research implementation commit in the design manifest before prediction. Never edit this file after registration. All work is limited to the Linux cloud and this research directory. No deployment.

## Intervention and isolation

Use the same B4 harness, live read-only stdio MCP catalog, synthetic project server, prompt, B2 argument guard and B3 validated interpreter. Pin Qwen3-4B-Instruct-2507 Q4_K_M (3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597), llama.cpp b13409 CPU, greedy seed 310617, context 8192, four threads, 160/192 tokens for plan/draft. One common proposal and guarded plan per question. Dispatch at most once per distinct plan on the question. Seal replies before drafting. One draft per distinct successful plan, reused exactly. Keep declines, invalid arguments and truncated responses. No resampling of completed requests. Resume only missing requests on technical interruption.

- **B** is the retained baseline, guarded plan and B3 interpreter. This is also the default with no configuration or an explicitly false research flag.
- **S** is B4, a research reference using the frozen B4 selector with the B3 interpreter. Its purpose is to isolate the interpreter's contribution.
- **R** uses the exact same selection, response and draft as S. Its interpreter requires unambiguous linguistic evidence for whether the named service is the caller or the recipient before producing a one-hop answer. Validate against the directed first-hop rows, environment, evidence and inference flags. Withhold a positive when the role is unclear or reliable supporting rows are missing. No lookup of the expected answer, graph, case identifier, family or language metadata by the interpreter. No changes to the selector. The research flag is off by default. Retain path and full-reach behavior.

B4 archive SHA-256 5fe8e1cf14beaaf432389530cee29be9bc4baff75411d56f23e8029bf8b1e9bd. B4 selector SHA-256 bc0a86f97bfd71586b0eb7da4801d4bbe0edfe418b8e8b641c56cd92624c7c2a. B3 interpreter SHA-256 0b73a2d58aefa2973c4f0c96a5f23dbbad74ffa5e150cad51736fe9e874f00e1. B4 grader SHA-256 973914929f574de7d13cd73bbaab7115ac52fb224d6477920acc694da29f614f.

## Independent wording and sampling

Freeze participant code, writer instructions and rubric before any writer generation. Use a separate offline Qwen2.5-1.5B-Instruct Q4_K_M (6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e) with abstract tasks and neutral subject slots only. Request English and Spanish independently in prespecified batch and slot order. The writer sees no old wording, participant implementation, hypotheses, graph, answer or output. Use the first eligible texts per language and intent. Reject malformed, repeated, wrong-language, ambiguous, directionally incorrect or scope-changing drafts, missing or extra entities and unrequested constraints. Log reasons and raw candidates. Additional fixed-seed batches only to fill deficits, never replace eligible items. No investigator rewriting. Permit only whitespace trimming, fixed environment prefixes and literal substitution. The semantic reviewer knows the intervention. Pair by the same intent, endpoints and environment. Check exact and slot-replaced uniqueness after case, accent, punctuation and space normalization against 376 pilot/B1–B4 entries and within B5. No participant may screen wording.

Use seed 315217 for project generation, assignment, fixed order and draft shuffling. Generate 20 new acyclic projects with distinct unused IDs, the same generator structure and B4 sampling quotas. Include both directions, deeper distractors and observed and terminal inferred links. There are 48 concepts, each asked once per language, totaling 96 per arm.

| Family in the mutually exclusive report | Questions | Composition |
|---|---:|---|
| One-hop neighbors | 40 | 20 incoming, 20 outgoing, present subject |
| Multi-hop directed path | 16 | Shortest directed path of at least two edges |
| Other path requests | 24 | 16 one-edge, 8 disconnected with a reverse route |
| Blast radius | 8 | All hops, 4 upstream and 4 downstream |
| Missing-subject control | 8 | 4 incoming, 4 outgoing |

Report all 40 genuine path questions together too, matching B4. Each project has one direct and one path concept, plus one control on eight distinct projects. Keep B4's 20 explicit canary questions with conflicting default data, including 8 direct, 8 path and 2 per control. Independently check directed distances, citation chains, inference flags, controls, language alignment and balance. Seal questions, fixture hashes, key, grader, transport and random arm mask before predicting. Commit the design fingerprint before the run. Keep the key out of prediction. Seal outputs before grading, then seal masked grades before decoding the mapping. No optional stopping, exclusions, post-outcome fixes or reuse of previous scores.

## Truth, accounting and inference

Use B4's strict evidence and answer rubric. Require all requested neighbors, correct direction, depth, via, exact inferred subset and endpoint citations with matching file, line and excerpt or inference marker and reason. For paths require exact ordered IDs with sufficient evidence. For disconnections require no_path with a matching disconnected lookup. Absent targets require unavailable and empty arrays. Invalid arguments, tool errors and invalid or truncated completions fail.

Report n/N separately per arm for these outcomes. Supported answers include correct evidence-backed positives and verified no_path, with grounded positives also shown separately. Unsupported is the original B4 measure of a positive assertion failing the strict rubric. Abstention is an explicit valid empty unavailable response, including correct abstentions on absent nodes. Incorrect content is a substantive answer with wrong IDs, order, inference labels or status, whether or not the reply contains evidence. A wrong positive also counts as unsupported under B4. Show this intersection explicitly as well as a disjoint accounting of supported, unsupported, abstention, other incorrect and invalid. Rejected calls and invalid completions are technical failures and never count as abstentions. Report exact correctness separately, including correct abstentions. Report baseline-correct path retention for each path family, with no ratio for an empty denominator.

Primary contrast is R minus B in grounded answers on the 40 one-hop questions. Use a two-sided exact paired randomization test flipping whole project differences together, including ties. Count absolute statistics at least as extreme as observed over all 2^20 assignments. Use a 95% paired percentile bootstrap, 20,000 resamples of whole projects, seed 315217, project order of first appearance within each slice and interpolation at (N-1)q. For slices with unequal sizes recompute the pooled rate denominator. Report the same paired comparisons descriptively by family and for R minus S, especially unsupported positives and abstentions. No significance claims from secondary comparisons. Keep both languages and all items on a project together.

## Decision fixed before evaluation

All gates must pass to advance to further research. Otherwise report FAIL and retain B. No result authorizes production changes.

1. All freezes, branch isolation, grading checks and the default-off development replay pass.
2. R improves one-hop grounded answers over B with two-sided p < 0.05 and a strictly positive lower confidence limit.
3. R improves one-hop grounded counts over B separately in English, Spanish, incoming and outgoing requests. Report each check.
4. R has fewer unsupported one-hop answers than S. A tie cannot demonstrate a reduction. This is a count guardrail, with the uncertainty reported.
5. R has no more unsupported positives than B overall, on one-hop, and on all paths. Check each separately.
6. R preserves every grounded positive of B and every grounded one-hop success of S. Check each separately.
7. R preserves every correct baseline path, with no reduction in complete path evidence.
8. R does not lose total correct full-reach responses or correct absent-node abstentions versus B. Check separately.
9. Complete one-hop evidence improves over B in each language and each direction. R and S share every retrieval exactly.

## Old data for regression only

Replay the entire archived B4 set, including the 40 old one-hop questions, through the same policy entry points using its frozen raw proposals, tool records and drafts. This is a deterministic regression replay. Do not regenerate historical model completions. Require canonical byte identity for every plan, response, error and answer between the unset and explicit-off modes and B4's archived B, and between the research reference S and archived S. Also verify original interpreter decisions and guarded plans. Run R on those same records. Report separately, with no pooling or inferential claims. These development outcomes cannot rescue or strengthen the new result.
