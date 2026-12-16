import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { dispatchTool, generateTickets } from "../src/engine.mjs";
import { withAssessment } from "../src/assessment.mjs";
import { cli, scratch, strict, ticketExample } from "./assessment-helpers.mjs";

test("priority is orthogonal to work type and a title cannot establish a defect", t => {
  const spec = ticketExample();
  strict(t, spec);
  const { tickets } = generateTickets(spec);
  assert.deepEqual(tickets.map(i => [i.workType, i.owner, i.scope, i.issueType, i.priority]), [
    ["verification", "operator", "deployment", "Task", "Highest"],
    ["defect", "maintainer", "upstream", "Bug", "Low"],
    ["review", "reviewer", "review", "Task", "Highest"],
  ]);
  assert.match(tickets[2].description, /responsibility require review/);
  for (const ticket of tickets) {
    assert.ok(ticket.description.includes(ticket.findingId));
    assert.ok(ticket.description.includes(ticket.evidence));
    assert.ok(ticket.checks.every(check => ticket.description.includes(check)));
    assert.doesNotMatch(ticket.description, /ADR|Fix implemented|validate-spec/);
  }
  spec.findings[0].sev = "low";
  spec.findings[1].sev = "critical";
  const next = generateTickets(spec).tickets;
  assert.deepEqual(next.map(i => i.priority), ["Low", "Highest", "Highest"]);
  const identity = ({ workType, owner, issueType, workId }) => [workType, owner, issueType, workId];
  assert.deepEqual(next.map(identity), tickets.map(identity));
  spec.findings[1].work.adr = "ADR 17";
  assert.match(generateTickets(spec, { owner: "maintainer", format: "md" }), /ADR 17/);
  spec.findings[1].work.checks = [];
  strict(t, spec, /work fields.*checks/);
});

test("Jira and Linear preserve identity, quoted CSV fields, action, responsibility and outcomes", () => {
  const spec = ticketExample();
  for (const format of ["jira-csv", "linear-csv"]) {
    const csv = generateTickets(spec, { format });
    const [, recovery, defect, review] = csv.trimEnd().split("\n");
    assert.match(recovery, /\[F1\] Verify ""cold"" recovery, before launch/);
    assert.match(recovery, /Reports, ""archive""/);
    assert.match(recovery, /verification · operator · deployment .*staging/);
    assert.match(recovery, /Restore a test backup.*elapsed time/);
    assert.match(defect, /defect · maintainer · upstream/);
    assert.match(defect, /work-defect.*owner-maintainer/);
    assert.match(defect, /exit status 2/);
    assert.match(review, /responsibility require review/);
    if (format === "jira-csv") {
      assert.match(recovery, /^Task,.*Highest,/);
      assert.match(defect, /^Bug,.*Low,/);
    } else {
      assert.match(recovery, /,1,"infra-audit/);
      assert.match(defect, /,4,"infra-audit/);
    }
    const only = generateTickets(spec, { format, scope: "upstream" }).trimEnd().split("\n");
    assert.equal(only.length, 2);
    assert.equal(only[1], defect);
  }
  spec.findings[0].work.component = "=demo\r\ncontinued";
  assert.match(generateTickets(spec, { format: "jira-csv" }), /,'=demo continued,/);
});

test("JSON, CLI, Markdown and MCP filter independent roles, scope and type without renumbering work IDs", t => {
  const spec = ticketExample();
  const path = join(scratch(t), "work.json");
  writeFileSync(path, JSON.stringify(spec));
  const original = generateTickets(spec);
  for (const [index, flags, args] of [
    [0, ["--owner", "operator"], { owner: "operator" }],
    [1, ["--scope", "upstream"], { scope: "upstream" }],
    [2, ["--work-type", "review"], { workType: "review" }],
  ]) {
    const result = generateTickets(spec, args);
    assert.equal(result.total, 1);
    assert.equal(result.tickets[0].workId, original.tickets[index].workId);
    assert.deepEqual(JSON.parse(cli("tickets", "--spec", path, ...flags)), JSON.parse(JSON.stringify(result)));
    assert.deepEqual(dispatchTool(spec, "infra_tickets", args), result);
    assert.ok(generateTickets(spec, { ...args, format: "md" }).includes(result.tickets[0].findingId));
  }
  assert.equal(generateTickets(spec, { owner: "maintainer", scope: "review" }).total, 0);
  for (const status of ["resolved", "mitigated", "inapplicable", "superseded", "closed"]) {
    spec.findings[0].work.status = status;
    spec.findings[1].assessment = { status };
    spec.findings[2].status = status;
    assert.equal(generateTickets(spec).total, 0);
    assert.equal(generateTickets(spec, { format: "linear-csv" }).trim().split("\n").length, 1);
  }
});

test("the searched scope and active deployment travel with the work", () => {
  const spec = ticketExample();
  const legacy = spec.findings[2];
  const scope = { pattern: "job contract", globs: ["*.md"], fileCount: 7 };
  legacy.evidence = { kind: "absent", scope };
  const review = { id: "review-1", title: "Parser result", impact: "Invalid job accepted", fix: "Return the agreed code",
    refs: [], file: "tests.txt:2", condition: "Invalid input", status: "defect", sev: "low", confidence: "high",
    requirement: "Return 2 for an invalid job", demonstrated: "The reproducer returned zero", rationale: "Contract test",
    check: "Assert exit code 2", revision: "rev1" };
  const plan = { profiles: [{ id: "pilot", environment: "pilot" }], reviews: [review] };
  const raw = withAssessment(spec, plan);
  const result = generateTickets(raw);
  const verification = result.tickets.find(row => row.findingId === legacy.id);
  assert.deepEqual(verification.searchedScope, scope);
  assert.equal(verification.environment, "pilot");
  assert.match(verification.description, /7 files.*\*\.md.*job contract/);
  assert.equal(verification.owner, "operator");
  const defect = result.tickets.find(row => row.findingId === review.id);
  assert.equal(defect.issueType, "Bug");
  assert.match(defect.description, /The reproducer returned zero/);
  assert.match(defect.description, /Assert exit code 2/);
  review.work = { ...spec.findings[0].work, type: "hardening" };
  assert.equal(generateTickets(withAssessment(spec, plan), { workType: "hardening" }).total, 1);
  review.work.owner = "invented";
  assert.throws(() => withAssessment(spec, plan), /work fields.*owner/);
});
