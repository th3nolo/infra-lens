# Evidence in adoption reviews

An adoption review answers a question about a specific use. Keep the source scan intact and add the operator's requirements with a [deployment plan](production-assessments.md). A section can be left open when the evidence is missing.

## Scope and omissions

A [library](../infra-lens/examples/library-review.json) has no deployment of its own. Its interface review found zero issues. A [scheduled worker](../infra-lens/examples/batch-review.json) has a single approved host and a restore objective. Its code review is pending. Both pass strict validation. Studio and Markdown display the reasons for missing sections and distinguish the two findings outcomes.

```sh
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/examples/library-review.json --strict
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/examples/batch-review.json --strict
```

Use the [section contract](../.agents/skills/infra-lens-onboarding/references/spec-schema.md#focused-reviews) for partial reviews. An explicit comparison requires distinct options. Structural validation checks required fields, identifiers and references. Independent source verification is a separate step.

## Prices and availability

`cost` and `export-md` accept the same scenario, tier and cost inputs. Studio applies an edit to the selected preset, marks the estimate as adjusted and starts from the original values on reset or a preset change. **Export estimate JSON** saves the effective inputs and breakdown. **Export spec** preserves the underlying model. The old `project.costSummary` is narrative context only.

```sh
node infra-lens/bin/infra-lens.mjs cost --spec infra-lens/examples/acme-saas.json --scenario pilot --api-instances 3
node infra-lens/bin/infra-lens.mjs export-md --spec infra-lens/examples/acme-saas.json --scenario pilot --api-instances 3
```

The pilot estimate changes from USD 231 to USD 269 per month when adding the third USD 38 instance. Rates are in USD. Each line rounds to the nearest whole dollar, with half dollars rounded up. The managed API rate rounds per instance before multiplication. Formula terms subtract free units before multiplying by quantity and rate. List workload and rate assumptions in `costModel.assumptions`. Specify zero for a known free component. A missing active rate leaves `totalMonthlyUsd` and `unitCostUsd` null with an `INCOMPLETE` result. The known subtotal excludes unpriced lines. A missing model yields `NOT_ASSESSED`.

For a checked amount or range, add entries like this to `costModel.estimates`. Each entry covers the original named scenario. Use either `total` or both inclusive endpoints.

```json
[
  { "scenario": "starter", "currency": "USD", "period": "month", "rounding": "nearest-dollar-per-line", "total": 137 },
  { "scenario": "pilot", "currency": "USD", "period": "month", "rounding": "nearest-dollar-per-line", "min": 220, "max": 240 }
]
```

A capacity tier may describe independent facts about topology, a provider agreement, an operator objective and a measured outcome. This example uses illustrative values.

```json
{
  "ha": true,
  "agreement": { "tier": "regional", "component": "Orders database", "source": "Database agreement v3, clause 4" },
  "serviceObjective": "99.5% successful checkout requests",
  "measuredAvailability": { "value": "99.4%", "window": "2026 Q2", "source": "Checkout report Q2" }
}
```

The agreement covers only the named dependency. Legacy `slaTier` values remain available. The exact labels “Zonal SLA” and “Regional SLA” are treated as declarations with an unknown source. An HA flag, replica count, `hasSla: true` alone or vague text leaves the tier unknown. An explicit denial, “No SLA”, “Sin SLA” or “Best effort” means none. Conflicts fail validation. `--sla true` requires a zonal or regional declaration. `--no-sla` requires explicit absence. Neither filter chooses unknown terms.

## Capacity tests and estimates

A threshold describes a planned test. A result needs both a structured target and an observation. These illustrative records represent 990 on-time jobs out of 1,000 submissions.

```json
{
  "scaling": {
    "capacityTests": [{
      "id": "deadline",
      "name": "Nightly import",
      "target": {
        "metric": "on time", "denominator": "submitted jobs", "unit": "%",
        "operator": ">=", "value": 99, "minSamples": 500,
        "environment": "pilot", "tier": "small", "workload": "nightly import"
      },
      "run": {
        "metric": "on time", "denominator": "submitted jobs", "unit": "%", "value": 99,
        "environment": "pilot", "tier": "small", "workload": "nightly import",
        "samples": 1000, "start": "2026-01-01T00:00:00Z", "end": "2026-01-01T06:00:00Z",
        "evidence": "Illustrative batch report 41"
      }
    }],
    "estimates": [{
      "id": "buffer", "kind": "model", "metric": "buffer limit", "unit": "MiB",
      "workload": "nightly import", "conditions": "one worker",
      "configured": 1024, "cap": 256, "derivation": "One shared cache budget capped at the buffer"
    }]
  }
}
```

The result is `pass` only for the stated workload and conditions. Selecting another tier returns `mismatch`. A comparable result below 99% returns `fail`. An observation lacking evidence, a positive sample count, an ordered time window with offsets or required fields returns `incomplete`. Removing the observation leaves the test `planned`. The report does not run benchmarks or independently verify external telemetry.

Use `statistic` (such as `p99`) or `denominator` on both records. Supply identical units and scope. Supported comparisons are `<`, `<=`, `=`, `>=`, and `>`. Use `scale --tier small --env pilot`, `infra_scale` or the Studio tier selector. Pricing scenarios can change the selected tier. The capacity simulator shows model headroom separately.

A model or assumption needs a source or derivation. Give a single `value` or a configured amount and cap expressed in the same unit. The example derives a 256 MiB bound from the minimum of both inputs. It says nothing about total process memory. Declare `resolution` for fractional values, for example 0.5 for half-unit precision. The default is one unit. The report never adds independent rows together.

## Work for operators, maintainers and reviewers

Attach a `work` object to a finding or a deployment plan review to describe what the assignee should do. This example is urgent operator verification.

```json
{
  "type": "verification",
  "owner": "operator",
  "component": "reports archive",
  "scope": "deployment",
  "environment": "staging",
  "checks": [
    "Restore an isolated test backup and compare record counts and checksums.",
    "Record elapsed time against the 30-minute recovery objective."
  ]
}
```

A reproduced CLI exit-code defect could instead have `type: "defect"`, `owner: "maintainer"`, `scope: "upstream"`, the CLI version as its environment, and a check that the regression test fails before the fix and returns the documented status afterward. Only a defect maps to Jira Bug. Linear retains intent in labels and the description. Priority follows the assessment or original severity. Supply `work.adr` only when that particular decision record is relevant.

| Assessment | Default work | Owner | Scope |
| --- | --- | --- | --- |
| Verify or blocker | verification | operator | deployment |
| Hardening | hardening | operator | deployment |
| Defect | defect | maintainer | upstream |
| Unclassified | review | reviewer | review |

Use `work.status` to mark completed work. The exporter excludes resolved, mitigated, inapplicable, superseded and closed items. It preserves the original finding ID and a stable `workId` across filters. Sequence numbers are display positions. Each ticket carries its evidence location or searched scope, recorded environment and completion checks.

```sh
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --owner operator --format jira-csv
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --scope upstream --format linear-csv
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --work-type review
```

The `infra_tickets` tool accepts `owner`, `scope` and `workType`. Studio applies its owner, severity, repository and search filters to local exports. No tracker requests are sent.
