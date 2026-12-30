// Offline characterization only: this is not a production snapshot implementation.
import { test } from "node:test";
import assert from "node:assert/strict";

const future = "2026-01-01T02:00:00.000Z";
const expired = "2025-01-01T00:00:00.000Z";
const now = Date.parse("2026-01-01T00:00:00.000Z");

function shallowCapture(source) {
  const date = source.nextCheckAt;
  if (Date.parse(date) <= now) throw new RangeError("expired");
  return structuredClone({ ...source, nextCheckAt: date });
}

function deferredCapture(source) {
  const date = source.nextCheckAt;
  if (Date.parse(date) <= now) throw new RangeError("expired");
  const copy = {};
  for (const key of Object.keys(source)) {
    Object.defineProperty(copy, key, {
      enumerable: true,
      get: key === "nextCheckAt" ? () => date : () => source[key],
    });
  }
  return structuredClone(copy);
}

// Exploration restricted to plain enumerable string-keyed records; not a clone replacement.
function recordCapture(source) {
  const date = source.nextCheckAt;
  if (Date.parse(date) <= now) throw new RangeError("expired");
  const seen = new WeakMap();
  function copy(value) {
    if (value === null || typeof value !== "object") return value;
    if (seen.has(value)) return seen.get(value);
    const result = {};
    seen.set(value, result);
    for (const key of Object.keys(value)) {
      result[key] = value === source && key === "nextCheckAt" ? date : copy(value[key]);
    }
    return result;
  }
  return copy(source);
}

function cyclicMonitor() {
  let reads = 0;
  const source = {
    get nextCheckAt() { return ++reads === 1 ? future : expired; },
    back: null,
  };
  source.back = { root: source };
  return { source, reads: () => reads };
}

test("a record walker can preserve the captured date through a root cycle", () => {
  const fixture = cyclicMonitor();
  const result = recordCapture(fixture.source);
  assert.equal(fixture.reads(), 1);
  assert.equal(result.back.root, result);
  assert.equal(result.back.root.nextCheckAt, future);
});

test("deferred fields still re-enter the source through a cycle", () => {
  const fixture = cyclicMonitor();
  const result = deferredCapture(fixture.source);
  assert.equal(fixture.reads(), 2);
  assert.equal(result.nextCheckAt, future);
  assert.equal(result.back.root.nextCheckAt, expired);
  assert.notEqual(result.back.root, result);
});

test("shallow copying also rereads the getter and breaks root identity", () => {
  const fixture = cyclicMonitor();
  const result = shallowCapture(fixture.source);
  assert.equal(fixture.reads(), 3);
  assert.equal(result.nextCheckAt, future);
  assert.equal(result.back.root.nextCheckAt, expired);
  assert.notEqual(result.back.root, result);
});

test("the initial expired check precedes unrelated getter execution", () => {
  let otherReads = 0;
  const source = { nextCheckAt: expired, get other() { otherReads++; return 1; } };
  for (const capture of [shallowCapture, deferredCapture]) {
    assert.throws(() => capture(source), { name: "RangeError", message: "expired" });
    assert.equal(otherReads, 0);
  }
});

test("eager copying changes error order for non-cloneable properties", () => {
  let laterReads = 0;
  const source = { bad: () => {}, get later() { laterReads++; return 1; } };
  assert.throws(() => structuredClone(source), { name: "DataCloneError" });
  assert.equal(laterReads, 0);
  assert.throws(() => structuredClone({ ...source }), { name: "DataCloneError" });
  assert.equal(laterReads, 1);
});

test("native clone changes accepted input domain relative to direct access", () => {
  const inherited = Object.create({ nextCheckAt: future });
  const fn = { nextCheckAt: future, extra: () => {} };
  const proxy = new Proxy({ nextCheckAt: future }, {});
  for (const value of [inherited, fn, proxy]) assert.equal(value.nextCheckAt, future);
  assert.equal(structuredClone(inherited).nextCheckAt, undefined);
  assert.throws(() => structuredClone(fn), { name: "DataCloneError" });
  assert.throws(() => structuredClone(proxy), { name: "DataCloneError" });
});
