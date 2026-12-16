# Pillar 3: Multi-Cloud Comparison & Honest Scale-to-Zero Analysis

## 1. The Scale-to-Zero Reality Check (`multicloud.scaleToZeroVerdict`)

For each component, identify the trigger that can bring it back, required state, expected idle time and the allowed delay. Distinguish a process with zero replicas from a bill with no fixed costs.

- For a scheduled migration, batch job or CLI, check whether any persistent listener or operator action is required between runs.
- For an HTTP callback, compare the upstream deadline with measured startup, network setup and connection time under a stated workload.
- For a live stream, determine whether connections must remain open and how reconnects affect delivery and billing.
- For a polling worker, check whether a separate scheduler or event source can wake it when work arrives. Verify that the backlog drains within the agreed window.
- For storage and networking, record costs that persist when compute stops. Calculate a billing crossover only if the selected rates and usage support it.

Use `scaleToZeroVerdict.headline` for the conclusion and cite the limiting input. Leave unknowns open when no run or contract establishes a condition.

---

## 2. Multi-Cloud Matrix (`multicloud.providers[]`)

Document the selected deployment target. When a comparison is requested, set `reviewScope.compareProviders` and compare distinct options using the same workload, time period and operational constraints. The following targets are examples.

| Candidate | Questions to verify |
| --- | --- |
| A managed container service | What does its selected revision policy keep warm? Are network, storage and support fees included? |
| A scheduled job service | What wakes a stopped worker? Which queue or storage charges recur? |
| A self-hosted deployment | Who owns maintenance, recovery and availability? How much capacity is already committed? |

For example, a team might be weighing GCP Cloud Run, AWS ECS, Azure Container Apps or a self-hosted container. Start from the team’s actual candidates. Document the region, SKU, contract and rate sources before comparing costs.

Each provider row needs a distinct `id`, a `name` and a description of `compute` or a reasoned `verdict`. Add database, queue, identity, edge and scale-to-zero details only where relevant. Record workload, currency, period and assumptions for any quoted range. Keep a provider's component agreement separate from the service objective.
