# Organization projection acceptance v1 (#129)

This is a new six-checkout public control, not the historical 44-checkout
`th3nolo` inventory or a recomputation of its 70 reported edges. In this
control the TypeScript and Node destinations are intentionally scanned, so a
mistake that promotes their declarations into the default topology is observable.
The checker also omits both destinations in a separate scan and verifies that
opt-in keeps them outside the graph while the ledger still records them.

| Source and destination | Independently checked declaration | Expected class |
|---|---|---|
| Execa → is-stream | [package.json:55](https://github.com/sindresorhus/execa/blob/6f856d55bd3ea8b3f240a7fc4502d2ac50697eec/package.json#L55) | library |
| Execa → TypeScript | [package.json:75](https://github.com/sindresorhus/execa/blob/6f856d55bd3ea8b3f240a7fc4502d2ac50697eec/package.json#L75) | build-tool |
| Execa → Node | [package.json:16](https://github.com/sindresorhus/execa/blob/6f856d55bd3ea8b3f240a7fc4502d2ac50697eec/package.json#L16) | runtime-pin |
| Git → sha1collisiondetection | [.gitmodules:2–3](https://github.com/git/git/blob/2b8f67cf026274450a444a363100d33b45040298/.gitmodules#L2-L3) and mode-160000 gitlink at the pinned Git tree | source |

Expected: CLI JSON, Mermaid and rendered Studio show the same **two** default
arrows and **four** opt-in arrows (adds two inter-repo build-tool edges). The ledger
retains two self edges and three other unverified runtime pins. The Node self
edge is itself a runtime pin; the TypeScript self edge is a build declaration.
Both modes preserve the raw ledger and all four independent citations. This
demonstrates classification of static declarations, not the dependency
revisions selected by a build. The local `org-scan.test.mjs` separately
exercises a mixed edge, including choosing a library citation instead of the
build-tool citation when non-architecture sites are excluded.

Prepare full checkouts at the revisions in [the inventory](org-projection-v1.json)
under a fresh fixture root. Example acquisition (shell assumes Node and Git;
no package install, build, or submodule execution):

```sh
export FIXTURE_ROOT="$(mktemp -d)"
node --input-type=module <<'JS'
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const manifest = JSON.parse(readFileSync("scripts/golden-regression/org-projection-v1.json", "utf8"));
for (const r of manifest.repositories) {
  const checkout = join(process.env.FIXTURE_ROOT, r.checkout);
  mkdirSync(checkout, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { stdio: "inherit" });
  git("init", "-q");
  git("fetch", "-q", "--depth=1", "https://github.com/" + r.repo + ".git", r.revision);
  git("checkout", "-q", "--detach", "FETCH_HEAD");
}
JS
CHROME_BIN=/path/to/local/headless-chromium \
  node scripts/golden-regression/check-org-projection.mjs "$FIXTURE_ROOT"
```

The checker is offline once the six checkouts exist. It requires the browser
instead of silently skipping Studio. Allow room for the Node and TypeScript
trees. No original private inventory or hosted CI is needed.
