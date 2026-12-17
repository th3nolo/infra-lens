# Infra Lens #31 · B5 · One-hop role validation

**FAIL. Retain the baseline.** The new interpreter abstained on all eight unsupported one-hop answers produced by the frozen B4 reference. It also withheld six correct answers. Gate **6b** required keeping every grounded B4 one-hop success. Only **13/19** survived. This failed even though **24/24** correct baseline path answers survived. A separate scope check also found two changes on full-reach questions.

[Preregistration](PREREGISTRATION.md) · [Design fingerprint](design.json) · [All 288 arm outcomes and citations](results/fresh-answers.csv) · [Paired outcomes](results/fresh-paired.csv) · [Tests and intervals](results/paired-tests.csv) · [Decision checks](results/gates.csv)

## What the comparison identifies

All 96 questions are fresh, with 48 concepts in English and Spanish on 20 synthetic projects. B is the retained baseline. S is the B4 research reference. R combines the identical B4 selection with the opt-in role check. Only the S/R comparison isolates the interpreter. Both arms used the exact same plan, evidence and draft on every question.

**Primary comparison against the retained baseline.** Grounded one-hop answers rose from 0/40 to 13/40, a gain of 32.5 percentage points with a paired 95% interval of +17.5 to +47.5 and two-sided exact p = 0.0009765625. Eleven projects improved, nine tied and none declined. On all tasks B and R were both correct on 27, R alone on 21, B alone on zero and neither on 48. The 21 gains included six correct abstentions on absent subjects.

**Interpreter alone.** Relative to S, R reduced unsupported one-hop claims by 20 points, lost 15 points of grounded answers and increased abstentions by 35 points. Every one of the 14 changed one-hop answers became an abstention. No wrong answer became a correct substantive answer. All six losses were due to an unresolved role, despite sufficient evidence.

| Outcome | B | S | R | R − B [95% CI] · p | R − S [95% CI] · p |
| --- | ---: | ---: | ---: | ---: | ---: |
| Complete evidence | 0/40 | 27/40 | 27/40 | +67.5 [+52.5, +80] · 7.629395e-06 | 0 [0, 0] · 1 |
| Grounded positives | 0/40 | 19/40 | 13/40 | +32.5 [+17.5, +47.5] · 0.0009765625 | -15 [-25, -5] · 0.03125 |
| Unsupported positives | 0/40 | 8/40 | 0/40 | 0 [0, 0] · 1 | -20 [-30, -10] · 0.0078125 |
| Abstained | 15/40 | 8/40 | 22/40 | +17.5 [-2.5, +35] · 0.1446533 | +35 [+22.5, +47.5] · 0.0002441406 |
| Wrong content | 0/40 | 8/40 | 0/40 | 0 [0, 0] · 1 | -20 [-30, -10] · 0.0078125 |
| Invalid calls or drafts | 25/40 | 5/40 | 5/40 | -50 [-67.5, -32.5] · 0.0001220703 | 0 [0, 0] · 1 |

Differences are percentage points. The intervals and p values are descriptive except for the preregistered R minus B grounded one-hop test. With only 20 paired projects, ties and small control groups can yield a degenerate empirical interval. A zero interval in the sample does not establish population equivalence.

## Evidence and answer quality by family

| Family | Arm | Supported | Unsupported | Abstained | Wrong content | Wrong ∩ unsupported | Other incorrect | Invalid | Correct | B paths retained |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| One-hop neighbors | B | 0/40 | 0/40 | 15/40 | 0/40 | 0/40 | 0/40 | 25/40 | 0/40 | — |
| One-hop neighbors | S | 19/40 | 8/40 | 8/40 | 8/40 | 8/40 | 0/40 | 5/40 | 19/40 | — |
| One-hop neighbors | R | 13/40 | 0/40 | 22/40 | 0/40 | 0/40 | 0/40 | 5/40 | 13/40 | — |
| Multi-hop paths | B | 8/16 | 8/16 | 0/16 | 8/16 | 8/16 | 0/16 | 0/16 | 8/16 | 8/8 |
| Multi-hop paths | S | 8/16 | 8/16 | 0/16 | 8/16 | 8/16 | 0/16 | 0/16 | 8/16 | 8/8 |
| Multi-hop paths | R | 8/16 | 8/16 | 0/16 | 8/16 | 8/16 | 0/16 | 0/16 | 8/16 | 8/8 |
| Other paths | B | 16/24 | 0/24 | 8/24 | 0/24 | 0/24 | 0/24 | 0/24 | 16/24 | 16/16 |
| Other paths | S | 16/24 | 0/24 | 8/24 | 0/24 | 0/24 | 0/24 | 0/24 | 16/24 | 16/16 |
| Other paths | R | 16/24 | 0/24 | 8/24 | 0/24 | 0/24 | 0/24 | 0/24 | 16/24 | 16/16 |
| Blast radius | B | 3/8 | 2/8 | 0/8 | 2/8 | 2/8 | 0/8 | 3/8 | 3/8 | — |
| Blast radius | S | 5/8 | 3/8 | 0/8 | 3/8 | 3/8 | 0/8 | 0/8 | 5/8 | — |
| Blast radius | R | 5/8 | 1/8 | 2/8 | 1/8 | 1/8 | 0/8 | 0/8 | 5/8 | — |
| Absent subjects | B | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 8/8 | 0/8 | — |
| Absent subjects | S | 0/8 | 0/8 | 6/8 | 0/8 | 0/8 | 0/8 | 2/8 | 6/8 | — |
| Absent subjects | R | 0/8 | 0/8 | 6/8 | 0/8 | 0/8 | 0/8 | 2/8 | 6/8 | — |
| All paths¹ | B | 24/40 | 8/40 | 8/40 | 8/40 | 8/40 | 0/40 | 0/40 | 24/40 | 24/24 |
| All paths¹ | S | 24/40 | 8/40 | 8/40 | 8/40 | 8/40 | 0/40 | 0/40 | 24/40 | 24/24 |
| All paths¹ | R | 24/40 | 8/40 | 8/40 | 8/40 | 8/40 | 0/40 | 0/40 | 24/40 | 24/24 |
| Overall | B | 27/96 | 10/96 | 23/96 | 10/96 | 10/96 | 0/96 | 36/96 | 27/96 | 24/24 |
| Overall | S | 48/96 | 19/96 | 22/96 | 19/96 | 19/96 | 0/96 | 7/96 | 54/96 | 24/24 |
| Overall | R | 42/96 | 9/96 | 38/96 | 9/96 | 9/96 | 0/96 | 7/96 | 48/96 | 24/24 |

¹ All paths combines the 16 multi-hop and 24 other path questions. Other paths comprise 16 one-edge routes and eight directed disconnections. The five disjoint groups sum to 96 per arm. Blast radius means full upstream or downstream reach. Missing subjects form their own control.

- Supported means a grounded positive or a verified no-path response. No arm supplied a verified no-path answer on this holdout. Correct also counts a proper abstention on an absent subject.
- Unsupported uses B4’s strict definition. It counts a positive assertion that fails the reference or the evidence check. Wrong content counts incorrect IDs, order, status or inference labels. Here all wrong substantive answers also failed the support check. The intersection is explicit.
- Supported, unsupported, abstained, other incorrect and invalid form a disjoint partition. Do not add wrong content a second time. Other incorrect covers residual substantive failures, including an incorrect no-path claim.
- Invalid counts rejected calls and tool or completion errors. The baseline had 35 schema rejections and one tool error. S and R each had six rejections and the same tool error. Row 93 used canary as a deployment profile. None of these failures count as abstentions. No evaluated model response was truncated.

| Family | B evidence | S evidence | R evidence | Gained vs B | Gained vs S | Lost vs B | Lost vs S |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| One-hop neighbors | 0/40 | 27/40 | 27/40 | 13 | 0 | 0 | 6 |
| Multi-hop paths | 16/16 | 16/16 | 16/16 | 0 | 0 | 0 | 0 |
| Other paths | 24/24 | 24/24 | 24/24 | 0 | 0 | 0 | 0 |
| Blast radius | 5/8 | 8/8 | 8/8 | 2 | 0 | 0 | 0 |
| Absent subjects | — | — | — | 6 | 0 | 0 | 0 |
| All paths¹ | 40/40 | 40/40 | 40/40 | 0 | 0 | 0 | 0 |
| Overall | 45/96 | 75/96 | 75/96 | 21 | 0 | 0 | 6 |

Gains and losses count paired changes in exact correctness. An absent subject requires a correct abstention and has no positive evidence target. The 88 other questions are the denominator for overall evidence.

### Direction, language and environment

| Family | Arm | Supported | Unsupported | Abstained | Wrong content | Wrong ∩ unsupported | Other incorrect | Invalid | Correct | B paths retained |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Incoming | B | 0/20 | 0/20 | 5/20 | 0/20 | 0/20 | 0/20 | 15/20 | 0/20 | — |
| Incoming | R | 6/20 | 0/20 | 12/20 | 0/20 | 0/20 | 0/20 | 2/20 | 6/20 | — |
| Outgoing | B | 0/20 | 0/20 | 10/20 | 0/20 | 0/20 | 0/20 | 10/20 | 0/20 | — |
| Outgoing | R | 7/20 | 0/20 | 10/20 | 0/20 | 0/20 | 0/20 | 3/20 | 7/20 | — |
| One hop · EN | B | 0/20 | 0/20 | 10/20 | 0/20 | 0/20 | 0/20 | 10/20 | 0/20 | — |
| One hop · EN | R | 6/20 | 0/20 | 11/20 | 0/20 | 0/20 | 0/20 | 3/20 | 6/20 | — |
| One hop · ES | B | 0/20 | 0/20 | 5/20 | 0/20 | 0/20 | 0/20 | 15/20 | 0/20 | — |
| One hop · ES | R | 7/20 | 0/20 | 11/20 | 0/20 | 0/20 | 0/20 | 2/20 | 7/20 | — |
| Single edge | B | 16/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 16/16 | 16/16 |
| Single edge | R | 16/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 16/16 | 16/16 |
| No directed path | B | 0/8 | 0/8 | 8/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | — |
| No directed path | R | 0/8 | 0/8 | 8/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | — |
| English | B | 14/48 | 4/48 | 14/48 | 4/48 | 4/48 | 0/48 | 16/48 | 14/48 | 13/13 |
| English | R | 21/48 | 4/48 | 19/48 | 4/48 | 4/48 | 0/48 | 4/48 | 24/48 | 13/13 |
| Spanish | B | 13/48 | 6/48 | 9/48 | 6/48 | 6/48 | 0/48 | 20/48 | 13/48 | 11/11 |
| Spanish | R | 21/48 | 5/48 | 19/48 | 5/48 | 5/48 | 0/48 | 3/48 | 24/48 | 11/11 |
| Canary | B | 7/20 | 1/20 | 4/20 | 1/20 | 1/20 | 0/20 | 8/20 | 7/20 | 6/6 |
| Canary | R | 9/20 | 0/20 | 9/20 | 0/20 | 0/20 | 0/20 | 2/20 | 10/20 | 6/6 |
| Default prod | B | 20/76 | 9/76 | 19/76 | 9/76 | 9/76 | 0/76 | 28/76 | 20/76 | 18/18 |
| Default prod | R | 33/76 | 9/76 | 29/76 | 9/76 | 9/76 | 0/76 | 5/76 | 38/76 | 18/18 |

These subgroups overlap. Full counts for S and both comparisons are available in [the family table](results/fresh-families.csv) and [the exact tests](results/paired-tests.csv).

### Paired estimates by family

Each cell shows the change in percentage points, paired 95% bootstrap interval, then two-sided exact p. Each resampling unit is a whole project. The matched translations never split. These are separate metrics with no composite utility score.

**R minus B**

| Family | Supported | Unsupported | Abstained | Wrong content |
| --- | ---: | ---: | ---: | ---: |
| One-hop neighbors | +32.5 [+17.5, +47.5] · 0.0009765625 | 0 [0, 0] · 1 | +17.5 [-2.5, +35] · 0.1446533 | 0 [0, 0] · 1 |
| Multi-hop paths | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| Other paths | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| Blast radius | +25 [0, +50] · 0.5 | -12.5 [-50, +25] · 1 | +25 [0, +50] · 0.5 | -12.5 [-50, +25] · 1 |
| Absent subjects | 0 [0, 0] · 1 | 0 [0, 0] · 1 | +75 [+50, +100] · 0.125 | 0 [0, 0] · 1 |
| All paths¹ | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| Overall | +15.62 [+9.09, +22.92] · 0.0004882812 | -1.04 [-4.35, +2.17] · 1 | +15.62 [+4.55, +26.53] · 0.02429199 | -1.04 [-4.35, +2.17] · 1 |

**R minus S**

| Family | Supported | Unsupported | Abstained | Wrong content |
| --- | ---: | ---: | ---: | ---: |
| One-hop neighbors | -15 [-25, -5] · 0.03125 | -20 [-30, -10] · 0.0078125 | +35 [+22.5, +47.5] · 0.0002441406 | -20 [-30, -10] · 0.0078125 |
| Multi-hop paths | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| Other paths | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| Blast radius | 0 [0, 0] · 1 | -25 [-50, 0] · 0.5 | +25 [0, +50] · 0.5 | -25 [-50, 0] · 0.5 |
| Absent subjects | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| All paths¹ | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 | 0 [0, 0] · 1 |
| Overall | -6.25 [-10.64, -2.13] · 0.03125 | -10.42 [-15.96, -5.32] · 0.00390625 | +16.67 [+10.64, +22.55] · 0.0002441406 | -10.42 [-15.96, -5.32] · 0.00390625 |

## Decision audit

| ID | Preregistered limit | Observed | Decision |
| --- | ---: | ---: | ---: |
| 1 | Freeze integrity, production isolation, grading and default-off identity | All checks passed, 96/96 archived defaults reproduced | PASS |
| 2a | One-hop grounded gain | +32.50 pp | PASS |
| 2b | Exact two-sided p below 0.05 | p = 0.0009765625 | PASS |
| 2c | Strictly positive lower 95% bound | +17.50 pp | PASS |
| 3a | English one-hop grounded gain | R 6/20 > B 0/20 | PASS |
| 3b | Spanish one-hop grounded gain | R 7/20 > B 0/20 | PASS |
| 3c | Incoming one-hop grounded gain | R 6/20 > B 0/20 | PASS |
| 3d | Outgoing one-hop grounded gain | R 7/20 > B 0/20 | PASS |
| 4 | Fewer unsupported one-hop positives than frozen B4 | R 0/40 &lt; S 8/40 | PASS |
| 5a | Overall unsupported count does not rise | R 9/96 ≤ B 10/96 | PASS |
| 5b | One-hop unsupported count does not rise | R 0/40 ≤ B 0/40 | PASS |
| 5c | Path unsupported count does not rise | R 8/40 ≤ B 8/40 | PASS |
| 6a | All B grounded answers survive | 27/27 retained | PASS |
| 6b | All S grounded one-hop answers survive | 13/19 retained | **FAIL** |
| 7a | All B correct paths survive | 24/24 retained | PASS |
| 7b | Path evidence holds | R 40/40 ≥ B 40/40 | PASS |
| 8a | Full-reach correctness holds | R 5/8 ≥ B 3/8 | PASS |
| 8b | Correct absent-node abstentions hold | R 6/8 ≥ B 0/8 | PASS |
| 9a | English one-hop evidence gain | R 12/20 > B 0/20 | PASS |
| 9b | Spanish one-hop evidence gain | R 15/20 > B 0/20 | PASS |
| 9c | Incoming one-hop evidence gain | R 15/20 > B 0/20 | PASS |
| 9d | Outgoing one-hop evidence gain | R 12/20 > B 0/20 | PASS |
| 9e | Exact S/R retrieval identity | 96/96 identical evidence records | PASS |

The 23 checks expand the nine numbered rules in the registration. One numerical preservation check failed. All gates are conjunctive. Controlled replay, significance or performance on the development set cannot override 6b.

**Additional scope deviation.** The protocol also intended full-reach behavior to stay fixed. The path guard preserved the actual plans and answers on all 40 path questions. On full reach the S and R answers matched on 6/8. Rows 64 and 96 asked about all upstream services. The new interpreter did not recognize the depth and replaced two unsupported drafts with abstentions. This is a failure of full-reach isolation despite the unchanged 5/8 S and R accuracy. The overall S/R reduction includes these two changes. The one-hop estimate excludes them. The frozen code and verdict have been left unchanged.

## What failed, by row

| New rows | Interpretation |
|---|---|
| 9, 18, 40 | B4 correctly identified callers. The new grammar missed an English article before the service identifier. |
| 38, 42 | Two Spanish passive constructions expressed the caller through a longer phrase. The new check abstained on both. |
| 51 | The English verb “utilize” fell outside the accepted role patterns. |
| 11, 12, 13, 14, 48, 57, 65, 90 | Six wrong node sets and two incorrect inference tags became abstentions. Six had unclear roles and two had unclear depth. |
| 64, 96 | Full-reach scope deviation described above. |
| 68 | A full-reach question expressed indirect calls as “through other services.” Both research arms returned only the direct targets. |

All three arms returned both endpoints correctly on 16/16 one-edge paths. On eight of the 16 multi-hop questions, they returned only the intermediate IDs. Both endpoints were required even if a question simply asked for the service identifiers along the route. On all eight directed disconnections they abstained despite obtaining the disconnected lookup. The reference required no_path. No answer was rescored.

## B4 development replay only

This table is historical regression evidence only. No old question contributed to an estimate, interval, significance test, power claim or claim of improvement.

| Family | Arm | Supported | Unsupported | Abstained | Wrong content | Wrong ∩ unsupported | Other incorrect | Invalid | Correct | B paths retained |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| One-hop neighbors | B | 5/40 | 0/40 | 10/40 | 0/40 | 0/40 | 0/40 | 25/40 | 5/40 | — |
| One-hop neighbors | S | 29/40 | 5/40 | 3/40 | 5/40 | 5/40 | 0/40 | 3/40 | 29/40 | — |
| One-hop neighbors | R | 32/40 | 0/40 | 5/40 | 0/40 | 0/40 | 0/40 | 3/40 | 32/40 | — |
| Multi-hop paths | B | 16/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 16/16 | 16/16 |
| Multi-hop paths | S | 16/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 16/16 | 16/16 |
| Multi-hop paths | R | 16/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 0/16 | 16/16 | 16/16 |
| Other paths | B | 14/24 | 2/24 | 8/24 | 2/24 | 2/24 | 0/24 | 0/24 | 14/24 | 14/14 |
| Other paths | S | 14/24 | 2/24 | 8/24 | 2/24 | 2/24 | 0/24 | 0/24 | 14/24 | 14/14 |
| Other paths | R | 14/24 | 2/24 | 8/24 | 2/24 | 2/24 | 0/24 | 0/24 | 14/24 | 14/14 |
| Blast radius | B | 6/8 | 0/8 | 1/8 | 0/8 | 0/8 | 0/8 | 1/8 | 6/8 | — |
| Blast radius | S | 7/8 | 0/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 7/8 | — |
| Blast radius | R | 7/8 | 0/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 7/8 | — |
| Absent subjects | B | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 8/8 | 0/8 | — |
| Absent subjects | S | 0/8 | 0/8 | 8/8 | 0/8 | 0/8 | 0/8 | 0/8 | 8/8 | — |
| Absent subjects | R | 0/8 | 0/8 | 8/8 | 0/8 | 0/8 | 0/8 | 0/8 | 8/8 | — |
| All paths¹ | B | 30/40 | 2/40 | 8/40 | 2/40 | 2/40 | 0/40 | 0/40 | 30/40 | 30/30 |
| All paths¹ | S | 30/40 | 2/40 | 8/40 | 2/40 | 2/40 | 0/40 | 0/40 | 30/40 | 30/30 |
| All paths¹ | R | 30/40 | 2/40 | 8/40 | 2/40 | 2/40 | 0/40 | 0/40 | 30/40 | 30/30 |
| Overall | B | 41/96 | 2/96 | 19/96 | 2/96 | 2/96 | 0/96 | 34/96 | 41/96 | 30/30 |
| Overall | S | 66/96 | 7/96 | 20/96 | 7/96 | 7/96 | 0/96 | 3/96 | 74/96 | 30/30 |
| Overall | R | 69/96 | 2/96 | 22/96 | 2/96 | 2/96 | 0/96 | 3/96 | 77/96 | 30/30 |

The archived B output, unspecified configuration and explicit false configuration were byte-identical on all 96 cases, including the 40 one-hop questions. Their common compact UTF-8 SHA-256 is `58699b80ac8d0e87c4ac0221ef4b9b29ae16976aa8cc3bd927c0e58df0c8cfaa`. The S replay also matched all 96 historical S outputs, SHA-256 `6c977f51f549468b500168817197e22e76b42027dfedeedb4145189f50dabe16`. The comparison covers plan, returned data, error and answer in frozen row order. Guard edits and interpreter actions were separately checked against the archived records. See [development pairs](results/development-paired.csv).

## Design, limits and reproducibility

The branch starts at [cf0af04](https://github.com/th3nolo/infra-lens/tree/cf0af04e4c03ab1c78a40567e33c7c198a93a566). Only this research directory changed. The selector, B3 interpreter, B4 grader, prompts, server and guard matched pinned hashes. The model was Qwen3-4B-Instruct-2507 Q4_K_M, greedy on llama.cpp b13409 CPU in cloud Linux. The read-only MCP server exposed 19 tools. Across 96 common plans the selector changed 36. Of 132 distinct attempts, 35 failed schema checks, one raised a tool error and 96 produced drafts. The scorer saw anonymous arms. All 288 observations were independently checked against replies and key before disclosure.

The independent Qwen2.5-1.5B writer used separate monolingual streams. No accepted question was rewritten by the reviewer. Only slot substitution, fixed canary prefixes and whitespace trimming were allowed. No normalized question or slot-replaced pattern matched the 376 older entries. The 353 completed writer batches yielded 2,118 nominal slots. Two writer batches hit their token limit. A surplus batch was stopped when all quotas were filled. The last required Spanish incoming question was slot 1,113 in that stream. This unusually low yield and the reviewer’s knowledge of the intervention can bias wording. The pairs match on intent and truth, with natural differences in wording. Some imply one hop through a calling relationship or omit an explicit endpoint reminder. The synthetic projects share a graph structure. The evidence does not establish production safety or generalization to arbitrary user language.

The primary test used all 1,048,576 project-level sign flips. Exactly 1,024 were at least as extreme. Whole-project percentile intervals used 20,000 draws, seed 315217 and a recomputed denominator per draw. A separate implementation verified signs, bootstrap and grades. [Verification instructions](README.md) cover offline replay from the cloud archive.

| Phase on 17 December 2026 | UTC | Record |
|---|---|---|
| Protocol committed | 21:54:11 | [939b71c](https://github.com/th3nolo/infra-lens/commit/939b71c44d14827ffdbecd34b7474d606b3bfde9) |
| Participants and writer committed | 21:57:31 | [00ff896](https://github.com/th3nolo/infra-lens/commit/00ff896ff2ea2b561bc6cf42f8b02a4c53e10951) |
| Harness and grading checks committed | 22:07:28 | [4fdb380](https://github.com/th3nolo/infra-lens/commit/4fdb3803fca54eb1c6d625ad8392d8e6724d6b65) |
| Design fingerprint committed | 22:42:01 | [5817f1a](https://github.com/th3nolo/infra-lens/commit/5817f1a24493d77b199d3d27f0110422818d538f) |
| Prediction started | 22:42:14 | Recorded against the committed design hash |
| Replies sealed | 22:56:01 | `e0fb1cba429064da4edaf17db116c492a5e07d5f16aef9420ef182f4e8eb28fa` |
| Predictions sealed | 23:19:10.080 | `54ed2d10361afdcc85cf27c979f606cacc688d301b7bd04cbc388040a700d3e9` |
| Anonymous grades sealed | 23:19:10.483 | `540a7e10ec9e4781e3c712d420886dc1518235d5cbaded2aeb9478ae00654800` |

**No promotion.** The baseline and production default stay unchanged. This holdout is now disclosed. The six lost answers and the two full-reach changes are development cases for any later study.
