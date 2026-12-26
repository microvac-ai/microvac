// Shows that the proof check fails when a budget rule is wrong, and that it cannot be bypassed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, describe } from "node:test";
import { prove, weakPoints } from "./prove.mjs";

const source = readFileSync(new URL("../../server/src/modules/budgets/domain/decisions.ts", import.meta.url), "utf8");
const directory = mkdtempSync(join(tmpdir(), "microvac-proof-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));

const mutations = {
  "the limit itself is allowed": ["(policy.spent >= policy.limit || policy", "(policy.spent > policy.limit || policy"],
  "a warning is sent with a hard stop": [" && !hardStop(policy);", ";"],
  "the threshold is rounded down": ["warnPercent + 99n) / 100n", "warnPercent) / 100n"],
  "an operator pause is ignored": ['return "paused_by_operator";', 'return "admitted";'],
  "the first policy is skipped": ["let i = 0;\n  while (i < scope.policies.length)", "let i = 1;\n  while (i < scope.policies.length)"],
  "the wrong scope is named": ["scopeIndex: i }", "scopeIndex: 0 }"],
};
describe("a wrong rule", { concurrency: 3 }, () => Object.entries(mutations).forEach(([name, [before, wrong]], index) => {
  test(`is not proved when ${name}`, async () => {
    assert.equal(source.split(before).length, 2, "the mutation must change exactly one place");
    mkdirSync(join(directory, String(index)));
    const file = join(directory, String(index), "decisions.ts");
    writeFileSync(file, source.replace(before, wrong));
    const { ok, output } = await prove(file);
    assert.equal(ok, false);
    assert.match(output, /could not be proved|might not hold|could not be maintained|on entry|[1-9]\d* errors?/);
  });
}));

test("a contract cannot be trusted instead of proved", () => {
  assert.deepEqual(weakPoints(source), []);
  for (const keyword of ["assume false", "havoc", "autohavoc", "extern", "impure", "skip"]) {
    assert.equal(weakPoints(`${source}\n  //@ ${keyword}\n`).length, 1, keyword);
  }
  assert.equal(weakPoints(`import { x } from "./x.js";\n${source}`).length, 1);
  assert.equal(weakPoints(source.replace("  //@ verify\n", "")).length, 1);
  assert.equal(weakPoints(`${source}\nfunction hidden() {\n  //@ verify\n  return 1;\n}\n`).length, 1);
});
