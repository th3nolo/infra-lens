# Production assessments

Start with the artifact you intend to operate. A monorepo can contain an API, a worker, a library and a dozen examples. They can share a dependency without sharing a running control. Infra Lens keeps the repository observations and projects them onto one or more deployment plans.

## Try a comparison

Run these commands at the Infra Lens repository root. Replace `../service` with a local source directory. Keep the generated files outside that directory.

```sh
node infra-lens/bin/infra-lens.mjs scan ../service --out raw.json
node infra-lens/bin/infra-lens.mjs assess --spec raw.json --plan infra-lens/examples/production-plan.json --out assessed.json
node infra-lens/bin/infra-lens.mjs findings --spec assessed.json --profile public --json
node infra-lens/bin/infra-lens.mjs why plan/availability --spec assessed.json --profile one-host
node infra-lens/bin/infra-lens.mjs checklist --spec assessed.json --profile public --json
node infra-lens/bin/infra-lens.mjs build-ui --spec assessed.json --profile internal --out studio.html
node infra-lens/bin/infra-lens.mjs export-md --spec assessed.json --profile public --out public.md
```

The [example plan](../infra-lens/examples/production-plan.json) contains hypothetical requirements. The `public` profile has a host-loss objective and incomplete failover evidence. It asks for a continuity test. The `one-host` profile cites the [example design](../infra-lens/examples/example-design.yaml), which explicitly allows only one serving host and no independent fallback. This conflicts with the stated objective, so the plan has a blocker. Neither result describes an outage or an upstream bug.

Open the HTML offline. Change **Deployment profile** to recalculate the actions. The findings tab includes the profile inputs, decisions, controls and retained observations. Graphs and repository inventory describe the scanned source. A deployment profile cannot establish the running topology.

## Select a real workload

Copy the example and keep only relevant profiles. Read `project.repos`, `evidence.controlScopes`, `evidence.imageCoverage.artifacts` and `project.coverage.analyzed` from the scan to select the target. A plan can be as small as `{"profiles":[{"id":"sdk","role":"library"}]}`.

```json
{
  "defaultProfile": "api",
  "profiles": [
    {
      "id": "api",
      "role": "service",
      "component": "services/api",
      "entry": "services/api/server.js",
      "artifact": "services/api/Dockerfile",
      "environment": "production",
      "stage": "planned",
      "exposure": "public",
      "workload": "Customer requests",
      "availability": "survive-host-loss",
      "servingHosts": 2,
      "origins": { "servingHosts": "proposed" },
      "controls": [
        {
          "rule": "iac",
          "component": "services/api",
          "environment": "production",
          "evidence": { "repo": "ops", "file": "deploy/api.yaml:7-12" },
          "reason": "The release manifest deploys this API image in production."
        }
      ]
    },
    { "id": "inventory", "role": "maintainer" }
  ]
}
```

| Input | Meaning |
| --- | --- |
| `id`, `label` | Unique profile key and optional display name. The key `all` selects a union. |
| `component`, `entry`, `artifact` | A component directory, name or node ID, a source path and an image definition. Use repository-relative forward slashes. Select an entry to narrow multiple listeners in one package. Choose the image separately when it lives outside the component. |
| `role` | `service`, `api` or `server` for a request path, `batch` or `worker` for a job, `library`, `cli` or `offline` for a user without a service. A `maintainer` or `build` profile can review native source. Unknown roles keep questions open. |
| `environment`, `stage` | An operator-defined environment. `planned` and `observed` distinguish a design from runtime evidence. An environment can be independent of the saved topology keys. |
| `exposure` | `public`, `private`, `internal`, `loopback` or `unknown`. Bind addresses alone cannot establish reachability. |
| `availability`, `servingHosts`, `fallback` | `survive-host-loss`, `downtime-accepted` or `unknown`. Supply independent host count and a boolean fallback only when known. A design blocker also needs a `topologyEvidence` citation and an explicit stage. Leaving out `fallback` keeps continuity open. |
| `workload`, `recovery`, `retention` | Purpose and measurable objectives, including rebuild and replay constraints. Recovery and retention generate an operator check. |
| `origins` | Per-field provenance. Values default to `supplied` when present and `unknown` when omitted. Use `proposed`, `inferred` or `observed` where appropriate. Inferences cannot establish a design blocker. |
| `controls` | A rule, matching component, reason and citation. For an entry-specific control, supply `entry` or explicitly attest `allEntries: true`. Optional environment constraints must match. A linked control is operator evidence and still needs operational confirmation. |

Without a plan the scan remains usable. The original priority stays in `sev`. Each new observation also has an `assessment` with its own priority, status, confidence, trigger, impact, rationale, mitigating evidence and next check. Matches from supported rules do not by themselves prove a defect.

| Decision | Interpretation |
| --- | --- |
| `verify` | Resolve an outstanding question. High or critical priority means verify urgently. |
| `hardening` | Optional improvement under the stated assumptions. |
| `defect` | A reviewer has documented a requirement and a demonstrated failure with high confidence. |
| `blocker` | The stated release requirement and cited evidence conflict. A proposed design can fail before deployment. |
| `mitigated`, `inapplicable`, `superseded` | Retained for review and omitted from the active checklist. |

Use `--decision verify --priority high` for urgent checks or `--include-resolved` to see all dispositions on `findings`. The `decisions` counts describe the filtered response. `dispositions` includes the full selected scope, and `outsideScope` counts original observations excluded by the target selection. For example, an HTTP entry alone says nothing about native reachability. Keep a whole-repository profile to inspect those observations. Use `--env production` or `--profile all` to combine profiles. A shared ID appears once with its individual `decisions`. The most urgent disposition leads. The original files and detection rules stay unchanged.

The MCP tools `infra_findings`, `infra_why_finding`, `infra_search` and `infra_tickets` accept `profile` and `env`. Read-only summary, checklist and findings resources use the saved default. Studio exports a full JSON snapshot with the selected default profile. Markdown and generated tasks reflect the selected view.

## Record a review

Use `origin.ref` from the original observation. `S1` is a display ID and may change after another scan. Add a `reviews` array to the plan. This example represents an additional operator recommendation.

```json
{
  "id": "restore-drill",
  "profiles": ["api"],
  "refs": [],
  "status": "verify",
  "sev": "medium",
  "repo": "ops",
  "file": "runbooks/restore.md:4-7",
  "title": "Measure a clean restore",
  "impact": "An untested restore may exceed the recovery window.",
  "condition": "Service must recover in four hours.",
  "rationale": "The runbook lists steps but gives no measured duration.",
  "fix": "Exercise the runbook on an isolated copy.",
  "check": "Record elapsed time and verify restored data integrity."
}
```

- An empty `refs` list identifies a manual addition. Several references merge observations. Multiple reviews can refer to the same observation to split work by owner. `replaces: true` marks originals superseded in the affected profiles.
- Explain dismissals with `rationale` and optionally supply `counterEvidence` as an array of citations. Use `requirement`, `demonstrated` and `confidence: "high"` for a defect or blocker. Reserve `critical` for a demonstrated defect or release blocker. A blocker requires `critical`. Keep the `plan/` ID prefix for generated checks.
- `assess` requires a separate output and binds the plan to the saved `scanMeta.snapshotId` when available. Include that ID in subsequent plans to detect a different input. Retain existing reviews when reassessing. Use `why` on the review ID to recover the original priorities, rules, evidence and limitations offline.
- A scan records a digest of scanner modules separately from the subject commit. A missing subject commit stays unknown for an archive or unverifiable working tree. Legacy reports keep their original fields. Content hashes detect mismatches and require an independently trusted input for authenticity.

## Verify the evidence

```sh
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs assessed.json --strict
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs assessed.json --strict --verify-source --source ../service --source operator=infra-lens/examples
```

The first command checks structure, unique IDs, ranges, references, inventory and snapshot consistency. It marks source proof **unverified** when no source was supplied. For a scan with a recorded commit, add `--revision <matching-commit>` to the second command. Set the revision from a trusted checkout or archive manifest. The flag states which revision you supplied and never fetches or checks out code.

Give each additional repository its own `--source ops=../operations` and, when pinned, `--revision ops=<commit>`. For offline review, `--inventory ops=trusted.json` accepts a separate trusted scan or `{"revision":"…","files":{"path":{"sha256":"…","lines":12}}}`. Captured excerpts also require the text or a matching trusted scan excerpt. Use inventories from an independent source. Verification checks cited file membership, line bounds, captured anchors and available digests. A contextual anchor identifies where to start a review. It cannot prove that something is absent or that the conclusion is correct.

## Static coverage and limits

- An import, construction, attachment and conditional activation are different observations. Literal Express-style middleware order, route prefixes and simple Nginx mappings can establish scoped configuration. Python startup guards and direct Go calls from `main` to a same-file tracing initializer retain the activation site. Cross-file startup, dynamic routes and unsupported frameworks may remain unresolved. The repository inventory preserves declarations for follow-up.
- Container coverage records owning root workflows, event, job, step, context and image. The scanner follows supported literal GitHub Actions, Gitea, GitLab, local workflows, package scripts and Compose selections. It distinguishes a configured build, a pull-request trigger and a matching smoke command. Dynamic templates, unsupported providers and unresolvable scripts stay open. The scanner never runs repository scripts, CI actions or containers.
- Source excerpts are opt-in. Review filenames, short signal tokens, operator evidence and optional source context before sharing. The offline report includes the complete underlying snapshot, including observations outside a selected profile.
