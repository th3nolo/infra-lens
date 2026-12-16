import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { scanRepository } from "../src/scanner.mjs";

function fixture(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "infra-lens-p0-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  return dir;
}

const app = "import express from 'express'\nconst app = express()\n";
const limit = "import rateLimit from 'express-rate-limit'\nconst throttle = rateLimit({limit:5})\n";
const endpoints = "app.get('/read', read)\napp.post('/write', write)\napp.listen(8000)";
function api(t, server, extra = {}) {
  return scanRepository(fixture(t, {
    "services/a/package.json": '{"name":"a","private":true}',
    "services/b/package.json": '{"name":"b","private":true}',
    "services/a/server.js": server, ...extra,
  }));
}
const rates = spec => spec.findings.filter(f => f.rule.id === "rate-limiting");

test("sibling imports, constructors and telemetry initialization cannot resolve another service's reviews", t => {
  for (const source of ["export const run = () => 42", limit.split("\n")[0], limit, "Sentry.init({})"]) {
    const s = api(t, app + endpoints, { "services/b/job.js": source });
    assert.equal(s.evidence.controlScopes.length, 1);
    assert.equal(s.evidence.controlScopes[0].rateLimit.status, "unknown");
    assert.equal(s.evidence.controlScopes[0].otel.status, "unknown");
    assert.equal(rates(s)[0].subject.component, "services/a");
    assert.equal(rates(s)[0].evidence.file, "services/a/server.js");
    assert.ok(s.findings.some(f => f.rule.id === "observability-otel"));
  }
});

test("clients, unused Express receivers and a sibling listener cannot establish coverage", t => {
  const check = body => api(t, app + limit + body);
  const sample = "cache.get('/cached', throttle)\nconst other = express()\nother.get('/hidden', throttle, read)\napp.listen(8000)";
  assert.equal(rates(check(sample)).length, 1);
  assert.equal(rates(check("app.use(throttle)\napp.listen(8000)\nconst other = express()\nother.listen(9000)")).length, 1);
  const mounted = check("app.use('/admin', admin)\napp.use(throttle)\n" + endpoints);
  assert.equal(mounted.evidence.controlScopes[0].rateLimit.status, "partial");
  assert.match(rates(mounted)[0].evidence.detail, /USE \/admin/);
  assert.equal(rates(check("app.get('env')\napp.use(throttle)\n" + endpoints)).length, 0);
});

test("attachment, declaration order, conditional activation and individual routes remain separate", t => {
  const check = body => api(t, app + limit + body);
  assert.equal(rates(check(endpoints)).length, 1);
  assert.equal(rates(check("other.use(throttle)\n" + endpoints)).length, 1);
  assert.equal(rates(check(endpoints + "\napp.use(throttle)")).length, 1);
  const gated = check("if (enabled) app.use(throttle)\n" + endpoints);
  assert.equal(gated.evidence.controlScopes[0].rateLimit.status, "conditional");
  const some = check("app.get('/read', throttle, read)\napp.post('/write', write)");
  assert.equal(some.evidence.controlScopes[0].rateLimit.status, "partial");
  assert.match(rates(some)[0].evidence.detail, /POST \/write/);
  const all = check("app.use(throttle)\n" + endpoints);
  assert.equal(rates(all).length, 0);
  const [scope] = all.evidence.controlScopes;
  assert.equal(scope.routes[1].attachment.line, 5);
  assert.equal(scope.routes[1].attachment.initialization.line, 4);
});

test("a literal proxy mapping resolves only the named service and location", t => {
  const s = api(t, app + endpoints, {
    "services/b/server.js": app + endpoints,
    "nginx.conf": "server {\n location /read {\n limit_req zone=rl;\n proxy_pass http://a:8000;\n }\n}",
  });
  const [a, b] = s.evidence.controlScopes.sort((x, y) => x.subject.component.localeCompare(y.subject.component));
  assert.equal(a.rateLimit.status, "partial");
  assert.equal(a.routes[0].attachment.proxy.line, 4);
  assert.equal(a.routes[1].status, "unknown");
  assert.equal(b.rateLimit.status, "unknown");
  assert.equal(rates(s).length, 2);
});

test("an observed tracing initializer differs from optional startup and an imported SDK", t => {
  for (const [line, state] of [["sentry_sdk.init()", "attached"], ["if enabled:\n    sentry_sdk.init()", "conditional"], ["import sentry_sdk", "unknown"]]) {
    const s = scanRepository(fixture(t, { "main.py": "from fastapi import FastAPI\n" + line + "\napp = FastAPI()" }));
    assert.equal(s.evidence.controlScopes[0].otel.status, state);
    assert.equal(s.findings.some(f => f.rule.id === "observability-otel"), state !== "attached");
  }
});

test("a startup provider behind a Go guard stays conditional and an unused helper stays unresolved", t => {
  const go = invocation => scanRepository(fixture(t, {
    "go.mod": "module sample\n", "main.go": "package main\nfunc main() {\n" + invocation +
      "\n  http.ListenAndServe(addr, handler)\n}\nfunc startProvider() {\n  otel.SetTracerProvider(tp)\n}\n",
  })).evidence.controlScopes[0].otel;
  const gated = go('  if os.Getenv("TRACE") == "1" {\n    startProvider()\n  }');
  assert.equal(gated.status, "conditional");
  assert.equal(gated.signal.guard.line, 3);
  assert.equal(gated.signal.startup.line, 4);
  assert.equal(gated.signal.provider.line, 9);
  assert.equal(go("  startProvider()").status, "attached");
  assert.equal(go("  startSomethingElse()").status, "unknown");
  const worker = scanRepository(fixture(t, {
    "main.py": "from fastapi import FastAPI\ndef worker():\n    sentry_sdk.init()\napp = FastAPI()",
  }));
  assert.equal(worker.evidence.controlScopes[0].otel.status, "unknown");
});

test("a different upstream port or a more specific gateway exception keeps the route open", t => {
  const gateway = config => api(t, app + endpoints, { "nginx.conf": "server {\n" + config + "\n}" });
  const base = "location / { limit_req zone=r; proxy_pass http://a:8000; }";
  assert.equal(rates(gateway(base)).length, 0);
  assert.equal(rates(gateway(base.replace("8000", "9000"))).length, 1);
  const bypass = gateway(base + "\nlocation /write { proxy_pass http://a:8000; }");
  assert.equal(bypass.evidence.controlScopes[0].rateLimit.status, "partial");
  assert.match(rates(bypass)[0].evidence.detail, /POST \/write/);
});

const workflow = (step, event = "pull_request") =>
  "on: " + event + "\njobs:\n  image:\n    runs-on: ubuntu-latest\n    steps:\n      - " + step + "\n";
function images(t, extra = {}) {
  return scanRepository(fixture(t, {
    Dockerfile: "FROM scratch\n", ".github/workflows/tests.yml": workflow("run: echo tests"), ...extra,
  }));
}
const builds = s => s.evidence.imageCoverage.artifacts;
const issue = s => s.findings.find(f => f.rule.id === "docker-ci");

test("only a build of the correct Dockerfile in an owned workflow satisfies the check", t => {
  const nested = "deps/lib/.github/workflows/ci.yml";
  const root = ".github/workflows/image.yml";
  const step = "uses: docker/build-push-action@v6\n        with:\n          file: ";
  assert.ok(issue(images(t)));
  const unrelated = images(t, { [nested]: workflow(step + "Dockerfile") });
  assert.ok(issue(unrelated));
  assert.deepEqual(unrelated.evidence.imageCoverage.excluded, [nested]);
  assert.ok(issue(images(t, { [root]: workflow(step + "deps/lib/Dockerfile") })));
  for (const body of [step + "Dockerfile", "run: docker build .", "uses: docker/build-push-action@v6"]) {
    const s = images(t, { [root]: workflow(body) });
    assert.ok(!issue(s));
    const [image] = builds(s);
    assert.equal(image.pullRequest, "configured");
    assert.equal(image.success, "unobserved");
    assert.equal(image.smoke, "unknown");
    assert.equal(image.builds[0].job, "image");
    assert.equal(image.builds[0].file, root);
  }
});

test("release-only builds, per-image contexts and ambiguous build instructions", t => {
  const result = images(t, {
    "apps/a/Dockerfile": "FROM scratch", "apps/b/Dockerfile": "FROM scratch",
    ".gitea/workflows/release.yaml": workflow("run: docker buildx build apps/a", "release"),
    ".github/workflows/version.yml": workflow("run: docker build -f $TARGET ."),
  });
  assert.deepEqual(issue(result).subject.artifacts.sort(), ["Dockerfile", "apps/b/Dockerfile"]);
  const image = builds(result).find(a => a.file.includes("apps/a/"));
  assert.equal(image.status, "configured");
  assert.equal(image.pullRequest, "unknown");
  assert.deepEqual(image.builds[0].events, ["release"]);
  assert.equal(image.builds[0].context, "apps/a");
  assert.ok(result.evidence.imageCoverage.unresolved.length);
});

test("follow local workflow and package script statically with citations, even in a cycle", t => {
  const path = ".github/workflows/child.yml";
  const child = workflow("run: node --run image\n      - uses: ./" + path, "workflow_call");
  const files = { [path]: child, "package.json": '{"scripts":{"image":"docker build -f Dockerfile ."}}' };
  assert.ok(issue(images(t, files)));
  const s = images(t, { ...files, ".github/workflows/root.yml": "on: push\njobs:\n  build:\n    uses: ./" + path });
  const [hit] = builds(s)[0].builds;
  assert.equal(hit.file, "package.json");
  assert.equal(hit.via.length, 2);
  assert.deepEqual(hit.events, ["push"]);
  assert.equal(builds(s)[0].builds.length, 1);
});

test("smoke evidence requires a matching image tag in the same job", t => {
  for (const tag of ["local:ci", "other:ci"]) {
    const s = images(t, { ".github/workflows/build.yml": workflow(
      "run: docker build -t local:ci .\n      - run: docker run --rm " + tag + " --version") });
    const [image] = builds(s);
    assert.equal(image.smoke, tag === "local:ci" ? "configured" : "unknown");
    assert.equal(image.success, "unobserved");
  }
});

test("the name of a build directory is insufficient and an indirect image step anchors the review", t => {
  const unrelated = workflow("run: go run build/pipeline.go lint");
  const files = { ".github/workflows/go.yml": unrelated };
  assert.equal(images(t, files).evidence.imageCoverage.unresolved.length, 0);
  const source = ".gitea/workflows/release.yml";
  const s = images(t, { ...files, [source]: workflow("run: go run build/pipeline.go docker-images", "push") });
  assert.equal(s.evidence.imageCoverage.unresolved.length, 1);
  assert.equal(issue(s).evidence.file, source);
  assert.equal(issue(s).evidence.line, 6);
  assert.match(issue(s).evidence.detail, /Indirect build command/);
  assert.equal(builds(s)[0].status, "unknown");
});

test("unsupported pipelines and job conditions cannot establish pull request coverage", t => {
  const unsupported = scanRepository(fixture(t, { Dockerfile: "FROM scratch\n",
    "azure-pipelines.yml": "steps:\n  - run: docker build .\n" }));
  assert.equal(builds(unsupported)[0].status, "unknown");
  assert.ok(issue(unsupported));
  const image = (action, event) => builds(images(t, { ".github/workflows/sub.yml": workflow(action, event) }))[0];
  assert.equal(image("if: false\n        run: docker build .").status, "unknown");
  const gated = image("if: github.event_name == 'release'\n        run: docker build .");
  assert.equal(gated.builds[0].conditional, true);
  assert.equal(gated.pullRequest, "unknown");
  assert.equal(image("run: docker build .", "\n  push:\n    branches: [pull_request]").pullRequest, "unknown");
  const local = images(t, {
    "apps/web/Dockerfile": "FROM scratch",
    ".github/workflows/local.yml": workflow("run: |\n          cd apps/web\n          docker build ."),
  });
  assert.equal(builds(local).find(a => a.file === "apps/web/Dockerfile").status, "configured");
  assert.deepEqual(issue(local).subject.artifacts, ["Dockerfile"]);
});

test("Compose service targets, explicit contexts and a second CI provider", t => {
  const files = {
    "web/Dockerfile": "FROM scratch", "server/Dockerfile.api": "FROM scratch",
    "compose.yml": "services:\n  web:\n    build: ./web\n  app:\n    build:\n      context: server\n      dockerfile: Dockerfile.api\n",
    ".github/workflows/web.yml": workflow("run: docker compose build web"),
    ".gitlab-ci.yml": "build:\n  script:\n    - docker build -f server/Dockerfile.api server\n",
  };
  const s = images(t, files);
  assert.deepEqual(issue(s).subject.artifacts, ["Dockerfile"]);
  assert.equal(builds(s).find(a => a.file.startsWith("web/")).builds[0].compose.service, "web");
  assert.equal(builds(s).find(a => a.file.startsWith("server/")).builds[0].provider, "gitlab");
  for (const cmd of ["name: Docker build", "run: echo docker build .", "run: go run tools/build.go docker", "run: docker build $CONTEXT"]) {
    assert.ok(issue(images(t, { ".github/workflows/ci.yml": workflow(cmd) })));
  }
});
