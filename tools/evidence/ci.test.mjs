// Shows what a person reads on a pull request, and that a missing comparison is never "no change".
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import { parseAnnouncement, parseCaseFile } from "./cases.mjs";
import { allCases, announcementOf, checkOf } from "./ci.mjs";
import { compareBehaviour, summarize } from "./compare.mjs";

const RULE = "server/src/modules/budgets/domain/policy.ts";
const axes = [{ name: "spend", values: ["0 %", "50 %", "100 %"].map((label, value) => ({ label, value })) }];
const behaviour = (id) => ({ id, title: `Title of ${id}`, axes, draw: { as: "symbols", along: "spend" } });
const ran = (results) => ({ status: "run", results: [...results] });
const cases = { behaviours: [{ modules: [RULE] }] };

function check({ stop = "..S", other = ran("..."), changes = [], files = [RULE] }) {
  const versions = [[behaviour("stop"), ran("..S"), ran(stop)], [behaviour("other"), ran("..."), other]];
  const behaviours = versions.map(([one, before, after]) => ({ ...one, before, after, ...compareBehaviour(one, before, after, changes) }));
  const announcement = { source: "fix(budgets): stop earlier", changes };
  return checkOf({ title: "Business rules", base: "a".repeat(40), head: "b".repeat(40), announcement, behaviours, summary: summarize(behaviours, changes) }, files, cases);
}

describe("the check on a pull request", () => {
  test("is green and short when nothing changes", () => {
    const { conclusion, title, summary, text } = check({});
    assert.deepEqual([conclusion, title], ["success", "no change in 6 cases"]);
    assert.match(summary, /Same result before and after: 2 of 2 behaviours/);
    assert.doesNotMatch(text, /Title of/);
  });

  test("shows a surprise, and only the behaviour that changed", () => {
    const { conclusion, title, text } = check({ stop: ".SS" });
    assert.deepEqual([conclusion, title], ["neutral", "1 surprise(s), 1 of 6 cases changed"]);
    assert.match(text, /Title of stop[\s\S]*SURPRISE, not announced/);
    assert.doesNotMatch(text, /Title of other/);
  });

  test("is green when the change was announced", () => {
    const changes = [{ id: "earlier", text: "Stop at 50 %.", behaviour: "stop", where: { spend: ["50 %"] } }];
    const { conclusion, title, text } = check({ stop: ".SS", changes });
    assert.deepEqual([conclusion, title], ["success", "1 of 6 cases changed"]);
    assert.match(text, /Announced \(earlier\)/);
  });

  test("never hides what was not compared", () => {
    const notRun = check({ other: { status: "not_run", reason: "The file does not exist." } });
    assert.deepEqual([notRun.conclusion, notRun.title], ["neutral", "no change in 3 cases, not everything was compared"]);
    assert.match(notRun.text, /NOT COMPARED/);
    const files = ["server/src/modules/new/domain/rule.ts", "server/src/modules/new/domain/rule.test.ts", "ui/src/main.tsx"];
    const noCase = check({ files });
    assert.equal(noCase.conclusion, "neutral");
    assert.match(noCase.summary, /No case covers these changed rules: server\/src\/modules\/new\/domain\/rule\.ts\./);
  });

  test("keeps the text of the pull request inside the block", () => {
    const changes = [{ id: "x", text: "````\n# Title", behaviour: "stop", where: {} }];
    assert.match(check({ changes }).text, /^`````text\n[\s\S]*\n`````$/);
  });
});

describe("the announcement of a pull request", () => {
  test("is empty without a block", () => {
    assert.deepEqual(announcementOf({ title: "refactor: x", body: null }), { version: 1, source: "refactor: x", changes: [] });
  });

  test("is the list in the block", () => {
    const body = 'Text\r\n```evidence\r\n[{ "id": "a", "text": "b", "behaviour": null }]\r\n```\r\nText';
    assert.deepEqual(announcementOf({ title: "fix: x", body }).changes, [{ id: "a", text: "b", behaviour: null }]);
    assert.throws(() => announcementOf({ title: "fix: x", body: "```evidence\nnot JSON\n```" }), /not valid JSON/);
  });
});

test("the case files work together, on files that exist", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const { behaviours } = parseCaseFile(allCases());
  for (const { id, modules } of behaviours) assert.ok(modules.some((path) => existsSync(join(root, path))), id);
  assert.deepEqual(parseAnnouncement(announcementOf({ title: "x", body: "" }), behaviours).changes, []);
});
