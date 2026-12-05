import assert from "node:assert/strict";
import test from "node:test";
import { nodeVersionProblem, requiredNodeVersion } from "./node-version.mjs";

test("accepts the required version and anything newer", () => {
  assert.equal(nodeVersionProblem("24.11.0", "24.11.0"), null);
  assert.equal(nodeVersionProblem("v24.23.0", "24.11.0"), null);
  assert.equal(nodeVersionProblem("26.8.1", "24.11.0"), null);
});

test("rejects an older Node with a fix in the message", () => {
  const problem = nodeVersionProblem("22.22.3", "24.11.0");
  assert.match(problem, /Node 22\.22\.3 is older than the required 24\.11\.0/);
  assert.match(problem, /PATH=/);
  assert.notEqual(nodeVersionProblem("24.10.9", "24.11.0"), null);
});

test("reads the requirement from the root package.json", () => {
  assert.match(requiredNodeVersion(), /^\d+\.\d+\.\d+$/);
});
