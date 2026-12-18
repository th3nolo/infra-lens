# golden-32-v2: un solo corpus de 32 repos

Reemplaza a `golden-32-v1` (nuestro) y a `org-32-reconstructed-v1` (el del repo, th3nolo/infra-lens @ `794eea4`). Archivos: `golden-32-v2.json` (corpus), `golden-32-v2.membership.json` (membresía congelada, ver "Cómo correrlo").

## Cifras esperadas del primer run

| | Esperado |
| --- | --- |
| Repos | 32 (31 `verified`, 1 `reference-only`: chromium) |
| Relaciones | 27 |
| **Medibles** | **18**, las 18 deben salir `detected` |
| Con match no exacto | 1 (`tidb-to-cockroachdb-org`, nivel `org`) |
| **Pending** | **9** |
| Negativas | 13: 8 deben salir `clear`, 5 `pending` |
| Negative hits / citas inválidas | 0 / 0 |

Línea esperada del reporte: `PASS · 18/18 measurable · 9 pending · 0/8 negative hits · 5 negatives not evaluated`. Ese "not evaluated" del texto cuenta también las negativas `pending` (cuenta de `summary.negativeUnevaluated`); no hacen fallar, solo un estado `not evaluated` real lo hace.

**Medibles (18):** freebsd-to-llvm, definitelytyped-to-typescript, vscode-to-typescript, rust-to-llvm-fork, rust-to-gcc-fork, clickhouse-to-llvm-fork, ollama-to-llamacpp, transformers-to-pytorch, vllm-to-pytorch, vllm-to-transformers, tidb-to-cockroachdb-org, tidb-to-etcd, tidb-to-pebble, cockroach-to-pebble, etcd-to-bbolt, etcd-to-raft, plotly-to-typescript, next-to-typescript.

**Pending (9):** nextjs-to-node, kibana-to-node, vscode-to-node (pin de runtime, el checker no los puede medir), tensorflow-to-llvm (falta lector de Bazel), chromium-to-llvm, chromium-to-node, chromium-to-v8, chromium-to-angle (chromium `referenceOnly`), firefox-to-webrtc (base vendorizada no inmutable).

## Qué verifiqué y qué no

- Los 32 pins son los de `golden-32-v1` (HEAD de la rama por defecto del 2026-12-18). Volví a comprobar que los 32 commits existen en GitHub.
- Cada línea citada la releí de raw.githubusercontent.com en su pin. Las líneas de los pares que solo traía el corpus reconstruido se movieron con el pin nuevo y las corregí (ver tabla).
- Medibilidad: corrí el código real de `check-org` y `scan-org` de `794eea4` sobre 31 repos fixture que contienen solo los archivos citados en su contenido del pin (más un árbol `contrib/llvm-project` para freebsd). Resultado: 18/18 detected, 8/8 negativas clear, 0 citas inválidas, passed. Con el mismo método, `golden-32-v1` tal cual sale FAIL: 12 detected, 3 missed (los tres pines de node) y 6 negativas `not evaluated`.
- **No es un replay completo de 32 checkouts.** Esta máquina tiene 1 CPU y 1 GB de RAM. El fixture prueba la semántica del checker sobre esas citas, no que el escáner encuentre las aristas en el árbol completo de cada repo. El primer run real con checkouts es el que lo confirma. Las relaciones con más riesgo en ese run son freebsd-to-llvm (árbol vendorizado real, aquí es un directorio simulado), vscode-to-typescript y next-to-typescript (alias npm a `@typescript/typescript6`) y ollama-to-llamacpp (el pin es un tag, no la revisión del roster).
- v3 no tiene filas para tidb, DefinitelyTyped, plotly, next.js ni vscode→TypeScript por package.json:268 (esos orgs/pares no estaban en su alcance). En esos casos la evidencia es la cita al pin y, donde aplica, el registry.

## Reglas de decisión

1. Si discrepan v2 y v3 y ambos tienen la cita verificada: gana v3 en identidad, v2 en tipado (`datasetType`).
2. Si solo uno tiene la cita verificada contra el sha: gana ese. Ninguno de los dos fijó sha en su verificación (v3 usa un snapshot HEAD anterior), así que la cita que cuenta es la que releí yo en el pin de este corpus.
3. Lo que el checker de hoy no puede medir va `pending` con la razón, no se deja medible.
4. Casos ya decididos por Manuel: tidb→cockroach a nivel org, tres submódulos con destino fork y upstream documentado, ollama→llama.cpp como build por FetchContent, tensorflow→llvm con lector de Bazel pendiente.

## Reconciliación relación por relación

`v1` = golden-32-v1 (dataset v2). `rec` = org-32-reconstructed-v1.

| Relación | v1 | rec | Decisión | Por qué |
| --- | --- | --- | --- | --- |
| freebsd→llvm | medible, vendored, dir `contrib/llvm-project` | pending ("el checkout acotado no ejercita el árbol") | **medible** (v1) | v2 tipa `vendors_source`. El pending de rec era por checkout acotado, no del escáner: el mapa `contrib/llvm-project` más el directorio existente emite la arista (probado en fixture). |
| DefinitelyTyped→TypeScript | medible, package.json:42 | no está | **medible** (v1) | v2 `build_dependency`, cita releída en el pin. |
| vscode→TypeScript | medible, package.json:268 | no está | **medible** (v1) | v2. v3 marca como falsa identidad otra fila (vscode-jsonrpc en test/smoke/package.json:24, publisher vscode-languageserver-node), no esta. La clave `typescript` es un alias a `@typescript/typescript6`, cuyo registro npm apunta a github.com/microsoft/TypeScript. |
| rust→llvm (fork) | destino `rust-lang/llvm-project`, upstream `llvm/llvm-project`, línea 26 | destino `llvm/llvm-project`, modo `upstream-attribution`, línea 31 | **destino fork**, upstream documentado, línea 26 | Regla decidida. v3 `sostiene` rust→rust-lang/llvm-project (.gitmodules url, gitlink). v2 dice `match upstream` hacia llvm, pero el escáner emite el fork. |
| rust→gcc (fork) | destino `rust-lang/gcc`, línea 47 | no está | **destino fork**, upstream `gcc-mirror/gcc` | Regla decidida. v3 `sostiene` rust→rust-lang/gcc. |
| clickhouse→llvm (fork) | destino `ClickHouse/llvm-project`, línea 147 | destino llvm, `upstream-attribution`, línea 151 | **destino fork**, upstream documentado, línea 147 | Regla decidida. v3 `sostiene`. |
| ollama→llama.cpp | medible, `version_pin` LLAMA_CPP_VERSION:1 `b13448` | pending, tag `b13269`, "el checkout del roster no es el pin del tag" | **medible**, tipado FetchContent (v2) | v2 `build_dependency_fetchcontent`. El join no exige que el tag sea la revisión del roster: el código de `org-scan` no compara pin con HEAD escaneado. Lo medible es el archivo de pin; el `FetchContent` (llama/server/CMakeLists.txt) no lo lee el escáner. El tag cambió de b13269 a b13448 con el pin. |
| transformers→pytorch | setup.py:143 | setup.py:143 | **medible** (ambos) | Coinciden. |
| vllm→pytorch | pyproject.toml:10 | igual | **medible** (ambos) | Coinciden. |
| vllm→transformers | requirements/common.txt:11 | igual | **medible** (ambos) | Coinciden. |
| tidb→cockroach | `to: cockroachdb`, match `org`, go.mod:43 | `tidb-pebble` exacto hacia `cockroachdb/pebble` y una negativa repo-nivel tidb→cockroach | **org** (v1) **más** `tidb-to-pebble` (rec) **más** la negativa de rec | Regla decidida. El go.mod de tidb requiere errors, pebble, fifo, logtags, redact y tokenbucket de cockroachdb, ningún módulo es `cockroachdb/cockroach` (v2 `exact` era identidad falsa). La negativa `no-tidb-to-cockroach` deja eso escrito y no choca con el positivo org (verifiqué `validateCorpus`). |
| tidb→etcd | go.mod:145 vía mapa | no está | **medible** (v1) | v2. Identidad de `go.etcd.io/etcd/client/v3` confirmada en v3 (filas etcd-operator→etcd, go-import). |
| cockroach→pebble | no está | go.mod:142 | **medible** (rec) | v3 `sostiene` cockroach→cockroachdb/pebble, go.mod:142. Destino fuera del roster. |
| etcd→bbolt | no está | server/go.mod | **medible** (rec), línea 25 | v3 `sostiene` (server/go.mod:25). La línea de rec (28) se movió. |
| etcd→raft | no está | server/go.mod | **medible** (rec), línea 30 | v3 `sostiene` (server/go.mod:30). La línea de rec (33) se movió. |
| plotly→TypeScript | no está | package.json:174 | **medible** (rec) | Cita releída en el pin (línea 174, `^7.0.2`). |
| next.js→TypeScript | no está | package.json:266 `5.8.2` | **medible** (rec), línea 309 | Con el pin nuevo la línea es 309 y es un alias `npm:@typescript/typescript6@6.0.2`. |
| next.js→node | medible, package.json:325 | no está | **pending** | Ver abajo (pines de runtime). |
| kibana→node | medible, package.json:76 y .nvmrc:1 | no está | **pending** | Ver abajo. |
| vscode→node | medible, .nvmrc:1 | no está | **pending** | Ver abajo. |
| tensorflow→llvm | pending (Bazel) | no está | **pending** | Regla decidida: `tf_http_archive` en third_party/llvm_openmp/workspace.bzl:21-27, sin lector de Bazel no sale arista. Para medirla hace falta un lector de .bzl. |
| chromium→llvm | pending | no está | **pending**, chromium `referenceOnly` | DEPS:1429-1432 y 582 (v2). |
| chromium→node | pending | no está | **pending** | DEPS:864-867 (v2). |
| chromium→v8 | no está | pending | **pending** (rec), DEPS:3380 | Releída en el pin. Destino fuera del roster, v2 no la lista. |
| chromium→angle | no está | pending | **pending** (rec), DEPS:2096-2097 | Releída en el pin. |
| firefox→webrtc | no está | pending | **pending** (rec) | Base vendorizada que no es checkout inmutable, no hay destino fijable. |

### Por qué los tres pines de node pasan a pending

`golden-32-v1` los tenía como medibles. En `794eea4` (el merge de #142) un `version_pin` con esquema `node-semver` cuya identidad sale solo del mapa del operador queda `identityVerified: false` (`org-scan.mjs`, `conventionalRuntimePin`). La arista no se une y `check-org` la reporta `missed`. Lo comprobé en fixture: las tres salen `missed` y el run falla. La relación existe (v2 `runtime_dependency` / `build_dependency`), lo que no existe es forma de medirla hoy. El corpus reconstruido tampoco las traía, probablemente por esto.

## Negativas

| Negativa | v1 | rec | Decisión |
| --- | --- | --- | --- |
| TypeScript→plotly, TypeScript→next.js, etcd→tidb, cockroach→tidb, plotly→next.js, next.js→plotly | no | sí, `kind manifest` con archivo | **medibles** (rec). 6 `clear` en fixture. |
| tidb→cockroach (repo) | no | sí | **medible** (rec), acompaña al positivo org. |
| cockroach→etcd | sí, sin `kind` | no | **medible**: agregué `kind manifest`, `file go.mod`. El checker solo marca `clear` una negativa con manifiesto, así que quedó limitada a la ruta manifiesto, igual que dice v2 (`verified_no_relation`, "complete for the manifest route"). La parte "Raft en el árbol" no se mide. |
| gcc→llvm, duckdb→clickhouse, pytorch→tensorflow, godot→llvm, linux→llvm | sí, sin `kind` | no | **pending**, con `kind` y el motivo de v2. Son afirmaciones de submódulo o vendorizado, o repos sin manifiesto, y `check-org` solo puntúa negativas de manifiesto. Sin `kind` el checker las reporta `not evaluated` y falla, por eso v1 no pasaba. gcc→llvm y linux→llvm son `not_fully_verified` en v2. |

## Qué se descartó de cada lado

**De golden-32-v1:**
- Los pines de node como medibles (arriba).
- `match: "upstream"` en los tres submódulos a fork. El checker reporta esas filas con match `exact` porque el destino es el fork, así que la etiqueta nunca se ejercía. Ahora `match` es el default y el upstream queda en el campo `upstream`.
- Negativas sin `kind` (6) y el bloque sin `scope`/`dependencyMap`. Sin mapa propio, el resultado dependía del mapa por defecto del escáner.
- Los números de `expectations` (15 medibles, 3 pending): no se sostienen contra `check-org` actual.

**De org-32-reconstructed-v1:**
- Sus 32 revisiones. Eran una línea base anterior; no se pueden mezclar con las citas v2 releídas. Quedan los pines de v1.
- Los modos `upstream-attribution` de rust→llvm y clickhouse→llvm (destino upstream con fork como arista física). Reemplazados por destino fork por decisión previa. **Consecuencia:** el nivel `upstream` del checker ya no se ejercita en ninguna fila. El único match no exacto del corpus es `tidb-to-cockroachdb-org` (`org`), que además es el que satisface la regla de acceptance "al menos un match no exacto". Si esa fila falla, el run falla por dos razones. Si quieren volver a cubrir `upstream`, se puede agregar una fila extra de atribución sin tocar las demás.
- Las líneas viejas de etcd→bbolt (28), etcd→raft (33), next.js→TypeScript (266) y el texto sin comillas de las citas de vllm y transformers (ahora es el texto de la línea tal cual, como en v1).
- El pending de ollama→llama.cpp ("Separate Ollama Golden covers that exact pair"): la relación sí es medible por el archivo de pin.
- El pending de freebsd→llvm como medido-solo-en-fuente.

## Cómo correrlo

```sh
node scripts/golden-regression/check-org.mjs golden-32-v2.json CLONES org-report \
  --expected-membership golden-32-v2.membership.json
```

`scope: "acceptance"` exige la membresía como segundo archivo. `check-org` rechaza el corpus si cambia cualquier relación, pin o entrada del mapa respecto de esa membresía (probado). Los 31 clones deben estar limpios en el pin de este corpus, no en el HEAD de hoy. `replay-org-batched.mjs` lee `org-32-reconstructed-v1.json` fijo en el código, hay que apuntarlo a este corpus antes de usarlo.

Siguiente paso fuera de lo que toqué: reemplazar `org-32-reconstructed-v1.*` por estos archivos en el repo y cambiar el gate para que use `golden-32-v2.json`. No hice push ni PR.
