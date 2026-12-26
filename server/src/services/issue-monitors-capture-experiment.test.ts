import { describe, expect, it } from "vitest";
import { prepareIssueMonitorUpdate, setTaskMonitorSchema } from "./issue-monitors.js";
import { prepareCaptureExperiment } from "./issue-monitors-capture-experiment.js";

const now = new Date("2026-01-01T00:00:00Z");
const future = "2026-01-01T03:00:00.000Z";
const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as Parameters<typeof prepareIssueMonitorUpdate>[0];
const board = { type: "board" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
const agent = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
type Input = NonNullable<Parameters<typeof prepareIssueMonitorUpdate>[1]>;

function run(fn: typeof prepareIssueMonitorUpdate, input: Partial<Input> | null, actor = board) {
  try { return { value: fn(issue, input as Input | null, actor, now) }; }
  catch (error) { return { error: { name: (error as Error).name, message: (error as Error).message } }; }
}

describe("actual input boundary", () => {
  it("parses JSON to data properties and rejects extra functions", () => {
    const parsed = setTaskMonitorSchema.parse(JSON.parse(JSON.stringify({ idempotencyKey: "x", monitor: { nextCheckAt: future, notes: "test" } })));
    expect(Object.getPrototypeOf(parsed.monitor)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(parsed.monitor!, "nextCheckAt")).toMatchObject({ value: future });
    expect(run(prepareCaptureExperiment, parsed.monitor)).toEqual(run(prepareIssueMonitorUpdate, parsed.monitor));
    expect(setTaskMonitorSchema.safeParse({ idempotencyKey: "x", monitor: { nextCheckAt: future, notes: "test", extra: () => 1 } }).success).toBe(false);
  });
  it("materializes a JavaScript accessor when passed through the schema", () => {
    let reads = 0;
    const input = { idempotencyKey: "x", monitor: { get nextCheckAt() { reads++; return future; }, notes: "test" } };
    const parsed = setTaskMonitorSchema.parse(input);
    const afterParse = reads;
    run(prepareIssueMonitorUpdate, parsed.monitor);
    expect(reads).toBe(afterParse);
    expect(Object.getOwnPropertyDescriptor(parsed.monitor!, "nextCheckAt")?.get).toBeUndefined();
  });
});

describe("isolated capture experiment against pre-snapshot service", () => {
  it("rejects expired dates before other properties for both", () => {
    for (const fn of [prepareIssueMonitorUpdate, prepareCaptureExperiment]) {
      const accesses: string[] = [];
      const input = new Proxy({ nextCheckAt: "2025-01-01T00:00:00Z", notes: "x" }, { get(target, key, receiver) { accesses.push(String(key)); return Reflect.get(target, key, receiver); } });
      expect(run(fn, input).error?.message).toContain("Monitor nextCheckAt must be in the future");
      expect(accesses).toEqual(["nextCheckAt"]);
    }
  });
  it("matches results for ordinary, extra-function, inherited, cyclic, null and proxy values", () => {
    const fixtures = [
      () => ({ nextCheckAt: future, notes: "test" }),
      () => ({ nextCheckAt: future, notes: "test", extra: () => 1 }),
      () => Object.assign(Object.create({ notes: "test" }), { nextCheckAt: future }),
      () => { const x: Record<string, unknown> = { nextCheckAt: future, notes: "test" }; x.extra = x; return x; },
      () => new Proxy({ nextCheckAt: future, notes: "test" }, {}),
      () => null,
    ];
    for (const fixture of fixtures) for (const actor of [board, agent]) {
      expect(run(prepareCaptureExperiment, fixture() as Input | null, actor)).toEqual(run(prepareIssueMonitorUpdate, fixture() as Input | null, actor));
    }
  });
  it("preserves CI guard refusal and does not mutate an ordinary monitor", () => {
    const make = () => ({ nextCheckAt: future, notes: "wait for CI", serviceName: "github-ci" });
    const reference = run(prepareIssueMonitorUpdate, make(), agent);
    expect(reference.error).toBeDefined();
    for (const fn of [prepareIssueMonitorUpdate, prepareCaptureExperiment]) {
      const input = make(); const before = { ...input };
      const result = run(fn, input, agent);
      expect(input).toEqual(before);
      expect(result.error).toEqual(reference.error);
    }
  });
  it("exposes the incompatible observable getter order", () => {
    function capture(fn: typeof prepareIssueMonitorUpdate) {
      const reads: string[] = [];
      const source = { get nextCheckAt() { reads.push("nextCheckAt"); return future; }, get notes() { reads.push("notes"); return "test"; } };
      const result = run(fn, source); return { reads, result };
    }
    const reference = capture(prepareIssueMonitorUpdate);
    const candidate = capture(prepareCaptureExperiment);
    expect(candidate.result).toEqual(reference.result);
    expect(reference.reads.filter(x => x === "nextCheckAt").length).toBeGreaterThan(candidate.reads.filter(x => x === "nextCheckAt").length);
    expect(candidate.reads.filter(x => x === "nextCheckAt")).toHaveLength(1);
    expect(candidate.reads).not.toEqual(reference.reads);
  });
  it("captures the first value even when later reads would change it", () => {
    function make() {
      let reads = 0;
      return { get nextCheckAt() { return ++reads === 1 ? future : "2025-01-01T00:00:00.000Z"; }, notes: "test" };
    }
    const reference = run(prepareIssueMonitorUpdate, make());
    const candidate = run(prepareCaptureExperiment, make());
    expect(candidate.error).toBeUndefined();
    expect(candidate).not.toEqual(reference);
  });
  it("compares getter mutations on the source", () => {
    function make() {
      const x = { nextCheckAt: future, get notes() { x.nextCheckAt = "2026-01-01T04:00:00.000Z"; return "test"; } };
      return x;
    }
    const reference = make(), candidate = make();
    const old = run(prepareIssueMonitorUpdate, reference), current = run(prepareCaptureExperiment, candidate);
    expect(reference.nextCheckAt).toEqual(candidate.nextCheckAt);
    expect(old).toEqual(current);
  });
  it("cannot stop a getter closed over its source reading that source", () => {
    let reads = 0;
    const source = { get nextCheckAt() { reads++; return future; }, get notes() { return source.nextCheckAt ? "test" : "never"; } };
    const result = run(prepareCaptureExperiment, source);
    expect(result.error).toBeUndefined();
    expect(reads).toBeGreaterThan(1);
  });
});