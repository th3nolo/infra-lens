# Pillar 1: Topology Classification & Visual Routing Rules

## 1. What to Inspect in Any Codebase

Before drawing a single node, gather primary evidence across every repository in the project:

| Artifact to Read | What to Extract |
| --- | --- |
| `Dockerfile`, `.dockerignore` | Base image, pinned SHA256 digest vs mutable tag, multi-stage vs single-stage, non-root `USER`, build args (`ARG`) vs runtime `ENV`, image bloat, `HEALTHCHECK`. |
| `compose.yaml` / `docker-compose.yml` | Local stateful services (DB engine + exact major version, Redis/Valkey flags like `appendonly` / `maxmemory-policy`, RabbitMQ/Kafka, MinIO). |
| Entrypoints (`entrypoint.sh`, `server.*`, `worker.*`, `main.*`) | Process roles (`api`, `worker`, `migrate`, `cron`), PID 1 signal forwarding (`exec`), graceful shutdown drain order, startup migrations & locks. |
| Reverse proxy (`nginx/*.conf`, `Caddyfile`, `traefik`, `envoy`) | Path rewrites (`/api/`, `/auth/`, `/webhooks/`), SSE/WebSocket settings (`proxy_buffering off`, `proxy_read_timeout`, `Connection ""`), TLS/proto forwarding, security headers (`CSP`, `HSTS`, `X-Frame-Options`, `server_tokens`). |
| Cloud / IaC (`terraform/`, `pulumi/`, `cdk/`, `fly.toml`, `docs/decisions/`) | Target cloud services, VPC egress, private IPs, proxies/sidecars, ALB/WAF, KMS, Secret Manager, state backend, cost estimates. |
| CI/CD (`.github/workflows/`, `.gitlab-ci.yml`, `dependabot.yml`) | SHA-pinned actions, least-privilege `permissions`, Docker build tests, schema drift checks, E2E sharding, CD automation (or lack thereof). |

## 2. Archetype-Driven Environment Comparison Model

Choose the environment tabs in `environments` based on the project's actual hosting archetype (every pair can be compared via **Flip A ⇄ B**, **Stacked 100%**, or **Side-by-Side**):

- **Archetype A — Self-Hosted / Provisional Hosting graduating to Managed Cloud (3–4 tabs):**
  1. **`current` (e.g., `coolify`, `vps`, `staging`):** What runs *today*, including provisional workarounds or missing routes.
  2. **`current_hardened` (optional Low-Cost / Free Hardened Option):** Only when starting on VPS/Coolify/bare-metal — how to make current hosting safe for early pilots at minimal cost (zero-open-port tunnel + free WAF, fixed reverse proxy, private observability, 3-2-1 off-site backups, external KMS if needed) with zero wasted work on cutover.
  3. **`planned` (e.g., `gcp`, `aws`, `azure`, `k8s`):** Target production architecture from ADRs/RFCs, flagging unimplemented prerequisites and code contradictions.
  4. **`recommended`:** Optimized target topology resolving code/infra contradictions with explicit `decisionRationale[]`.
- **Archetype B — Already Cloud-Native (Serverless FaaS, Managed Containers, or Managed Kubernetes — 2–3 tabs):**
  1. **`current`:** Deployed cloud topology as verified in IaC/manifests.
  2. **`recommended` (and optionally `target_scale`):** Hardened production topology closing SPOFs, IAM gaps, WAF/rate-limiting, and cost/scaling bottlenecks. (Do **not** invent a `current_hardened` VPS tab for a cloud-native AWS Lambda or EKS project.)

> **Zero-Waste Transition Rule (when graduating from self-hosted):** Ensure `current_hardened` → `recommended` requires minimal/zero application rewrites (same container image, compatible KMS/secrets strategy, same DB migrations, same origin contract) and document cutover steps in `decisionRationale[]`.

## 3. Zone & Node Classification Rules

Organize every topology into **3 vertical zones** on a `1200 × 600` SVG canvas (`"viewBox": "0 0 1200 600"`):

| Zone | X-Range (Recommended) | What Belongs Here |
| --- | --- | --- |
| **Zone 1: External / Clients / Edge** | `x: 14..206` (`w: 192–206`) | Browsers/Mobile apps, External APIs/Webhooks (Telegram, Stripe, WhatsApp), Edge Load Balancer / WAF / Cloud Armor. |
| **Zone 2: Compute / Static / CI** | `x: 228..896` (`w: 632–668`) | Reverse proxies, Static CDN buckets, API servers, Background Workers, Migration/CLI Jobs, CI/CD + IaC pipelines. |
| **Zone 3: Stateful / Data / Security** | `x: 924..1186` (`w: 258–262`) | Primary DB (PostgreSQL/MySQL), Cache/Queue Broker (Valkey/Redis/SQS), Object Storage, KMS + Secret Manager + Observability. |

### Node Status Semantics
- **`"ok"` (Green):** Properly configured, stateless or appropriately protected, no blocking flaws.
- **`"warn"` (Amber):** Operational risk, SPOF (no HA / single node / concurrency=1), missing telemetry, or pending non-critical prerequisite.
- **`"critical"` (Red + pulse):** Production blocker, broken routing (e.g. 405 webhook), missing KMS forcing `NODE_ENV=development`, unsafe shutdown killing live streams, or missing IaC/CD.

### Node Sizing & Text Limits (Prevent Clipping)
- Standard canvas: `"viewBox": "0 0 1200 600"` for up to ~12 nodes; expand height (e.g. `1200 × 840`) for 12–25+ microservices (the Studio provides interactive zoom/pan).
- Width `w`: `162–214`; Height `h`: `82–112`.
- `label`: `<= 26 chars` (recommended `<= 20`); `sub`: `<= 34 chars` (recommended `<= 26`); `badge`: `<= 26 chars` (recommended `<= 18`).
- **Self-Explanatory Badges (No Cryptic ADR Codes):** Never put unexplained internal checklist IDs (e.g., `"A1,A3,A4,A5,A9"` or `"PR-42"`) on visual node badges or edge labels. Use human-readable labels (e.g., `"Missing KMS/Pool/SSE"`, `"KMS unimplemented"`) and keep internal ADR IDs in the node's `notes` field alongside their plain-English meaning.
- **No Segment-Node Crossings:** `validate-spec.mjs --strict` checks every explicit `pts` polyline segment against every non-endpoint node box to prevent lines drawing behind intermediate cards.

## 4. Orthogonal Edge Routing & Anti-Overlap Geometry Rules

To guarantee clean, non-overlapping diagrams across all viewports (no horizontal scrollbar on desktop, readable on mobile):

1. **Always define explicit `pts` + `(lx, ly)`** on every edge in `environments.<key>.edges[]`:
   - `pts`: array of `[x, y]` waypoints moving strictly horizontally and vertically (`90°` bends, auto-rounded with `12px` radius by Infra Studio).
   - Start and end points MUST attach cleanly to node border midpoints (or offset ports like `y + 28` and `y + 78` when two bidirectional edges connect the same pair of nodes).
2. **Minimum Gutter Widths:**
   - Horizontal gap between adjacent node columns that share a labeled edge MUST be **`>= 110px`** (ideally `150–170px` for bidirectional pairs like `API ↔ DB`).
   - Vertical gap between parallel bidirectional edges MUST be **`>= 48px`**, with the top label placed `22px` above the top line and the bottom label placed `22px` below the bottom line.
3. **Never Route Behind Another Node:**
   - If a bottom-row node connects back to a left-column external node (e.g. `Worker → Telegram`), route through the dedicated **bottom bus lane** (`y = 544..558`) below all nodes.
   - If a middle/bottom compute node connects to the top-right DB, use staggered horizontal highway lanes (`y = 230`, `y = 295`, `y = 558`) so no two labels share the same `(x, y)` region.
4. **Keep Edge Labels Short (`<= 24 chars`):**
   - Prefer `"TX + outbox"`, `"LISTEN/NOTIFY"`, `"PSC (BullMQ)"`, `"POST /webhooks (405!)"` over long sentences.
   - Put verbose details in the node's `notes` field and `flowDescriptions`.
5. **Validate Geometrically (Recursive Across L2 + L3/L4):**
   - Always run `node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs <spec.json> --strict` — it recursively verifies every node box, every edge label bounding box, Liang-Barsky segment-vs-node crossings across both `environments` and `views`, `childViewId` DFS cycle safety, and `flowSteps` references.

## 4.5 C4 Level 3/4 Service Internals (`views`) & Numbered Flow Walkthroughs (`flowSteps`)

When auditing core services (e.g., `api`, `worker`, `gateway`), add hierarchical drill-down views in `spec.views` so reviewers can click `⊞ N` or double-click a container to inspect its real code modules without cluttering the L2 container canvas:

1. **Link Parent → Child via `childViewId`:** Set `"childViewId": "<env>-<nodeId>"` on the L2 node (and `"parentEnv"`, `"parentNodeId"`, `"level": "L3"` on the view in `spec.views`). To enable **Recursive Compare A ⇄ B Internal Diff**, give matching nodes in both `current`/`staging` and `recommended` their own child views (`staging-api` ⇄ `recommended-api`) reusing stable internal component `id`s (e.g., `router`, `auth`, `db-writer`, `ext-edge`, `ext-pg`) so `diffViews` computes crisp property deltas!
2. **External Boundary Context (`external: true`):** Place upstream callers (Edge/ALB/Proxy) in the left zone and downstream datastores/brokers/KMS in the right zone with `"external": true`. Infra Studio renders them as calm dashed recessed boundary cards with a muted `EXT` tag and excludes them from the `⊞ N` internal component count.
3. **Numbered Flow Walkthroughs (`flowSteps`):** Define key request/async journeys in `spec.flowSteps.<flowKey>.steps[]` (`{ step, viewId, from, to, label, note }`). Steps can seamlessly cross from an L2 environment (`"recommended"`) into an L3 child view (`"recommended-api"`) — stepping with `◀` / `▶` in the Studio automatically flies into the matching view and highlights the active hop.

---

## 5. Edge & Origin Architecture Decision Framework (Unified ALB vs. Split Subdomains)

Whenever recommending a `recommended` topology that changes ingress/edge routing (such as unifying Frontend + Backend behind a single External ALB/CloudFront/Front Door vs. keeping split `app.<domain>` + `api.<domain>` subdomains), **never recommend by reflex**. Evaluate all 4 criteria against actual code evidence and record the verdict in `spec.decisionRationale[]`:

| Criterion | Favors Unified Edge (Same-Origin URL Map) | Favors Split Subdomains (`app.` + `api.`) |
| --- | --- | --- |
| **1. Client Auth & Cookie Model** | Frontend already uses `baseUrl: "/api"` + `credentials: "same-origin"` (first-party `SameSite=Lax` cookies, zero CORS preflights, zero `crossSubDomainCookies` blast radius). | Frontend uses Bearer tokens/JWTs (not cookies) OR strict security isolation forbids sharing origin between UGC/SPA and API endpoints. |
| **2. Streaming (SSE / WebSockets)** | Eliminates an intermediate Nginx reverse-proxy container hop (which risks buffering and 60s read-timeout drops) by routing `/api/*` straight from ALB to compute. | Already using direct ALB-to-API without an intermediate frontend proxy container. |
| **3. Hosting Locality & Cost** | Frontend and backend live in the same cloud where an External ALB is already provisioned (adding an Object Storage + CDN backend bucket costs ~$1–3/mo and removes a container). | Frontend is hosted on an external platform (Vercel, Cloudflare Pages, Netlify) separate from the backend cloud. |
| **4. External SDKs & Webhooks** | **Hybrid Dual-Host Sweet Spot (best of both worlds on 1 ALB):** Add two host rules to the *same* ALB URL Map — `app.<dom>` serves same-origin `/api/*`, `/auth/*` + `/*` SPA for browsers, while `api.<dom>` routes `/*` directly to API for external SDKs and webhooks (zero extra ALB cost). | Dedicated API Gateway/edge policy completely decoupled from web traffic. |

### Mandatory Caveats to Check & Document in `decisionRationale[].tradeoffsAndCaveats`
- **Object Storage SPA Fallback Status Code:** GCP Cloud Storage Backend Buckets with `not_found_page = "index.html"` serve the SPA shell on deep links (`/items/:id`) with **HTTP `404`** status unless paired with a CDN/edge rewrite or tiny static container (while `/assets/*` missing chunks must remain `404`). Flag this honestly!
- **Always document `when NOT to use it`** so reviewers can audit the recommendation transparently and export an ADR Diff JSON (`infra-lens diff --from <planned> --to recommended`) to amend their ADRs cleanly.

