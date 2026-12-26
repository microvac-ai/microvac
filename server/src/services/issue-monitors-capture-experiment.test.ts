import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, registerMonitorKind } from "@paperclipai/shared";
import { GlobalPolicyStore, mountGlobalPolicies } from "../microvac/global-policies/store.js";
import { prepareIssueMonitorUpdate } from "./issue-monitors.js";
import { prepareCaptureExperiment } from "./issue-monitors-capture-experiment.js";

const now = new Date("2026-01-01T00:00:00Z");
const future = "2026-01-01T03:00:00.000Z";
const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as Parameters<typeof prepareIssueMonitorUpdate>[0];
const board = { type: "board" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
const agent = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
type Input = NonNullable<Parameters<typeof prepareIssueMonitorUpdate>[1]>;
function run(fn: typeof prepareIssueMonitorUpdate, input: unknown, actor = board) {
  try { return { value: fn(issue, input as Input, actor, now) }; }
  catch (error) { return { error: { name: (error as Error).name, message: (error as Error).message, status: (error as { status?: number }).status } }; }
}

describe("capture candidate compared with pre-snapshot service", () => {
  it("retains the receiver of inherited getters using private fields", () => {
    class InputObject {
      #notes = "private";
      nextCheckAt = future;
      get notes() { return this.#notes; }
    }
    for (const actor of [board, agent]) {
      expect(run(prepareCaptureExperiment, new InputObject(), actor)).toEqual(run(prepareIssueMonitorUpdate, new InputObject(), actor));
    }
  });
  it("retains primitive rejection", () => {
    for (const actor of [board, agent]) for (const input of [42, "abc", true]) {
      expect(run(prepareCaptureExperiment, input, actor)).toEqual(run(prepareIssueMonitorUpdate, input, actor));
    }
  });
  it("compares ordinary, extra-function and proxy monitors for both actors", () => {
    const fixtures = [
      () => ({ nextCheckAt: future, notes: "test", extra: () => 1 }),
      () => new Proxy({ nextCheckAt: future, notes: "test" }, {}),
      () => null,
    ];
    for (const actor of [board, agent]) for (const fixture of fixtures) {
      expect(run(prepareCaptureExperiment, fixture(), actor)).toEqual(run(prepareIssueMonitorUpdate, fixture(), actor));
    }
  });
  it("rejects an expired date before reading any other property", () => {
    for (const fn of [prepareIssueMonitorUpdate, prepareCaptureExperiment]) for (const actor of [board, agent]) {
      const reads: string[] = [];
      const input = new Proxy({ nextCheckAt: "2025-01-01T00:00:00Z" }, { get(target, key, receiver) { reads.push(String(key)); return Reflect.get(target, key, receiver); } });
      expect(run(fn, input, actor).error?.message).toContain("must be in the future");
      expect(reads).toEqual(["nextCheckAt"]);
    }
  });
  it("keeps the first validated date when later actor access mutates the source", () => {
    function make() {
      const input = { nextCheckAt: future, notes: "test" };
      const actor = { get type() { input.nextCheckAt = "2026-01-01T05:00:00.000Z"; return "board" as const; } } as typeof board;
      return { input, actor };
    }
    const original = make(), candidate = make();
    const reference = run(prepareIssueMonitorUpdate, original.input, original.actor);
    const result = run(prepareCaptureExperiment, candidate.input, candidate.actor);
    expect(result.value?.executionPolicy).toMatchObject({ monitor: { nextCheckAt: future } });
    expect(reference.value?.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T05:00:00.000Z" } });
  });
  it("allows indirect source reads by other getters", () => {
    let reads = 0;
    const input = { get nextCheckAt() { reads++; return future; }, get notes() { return input.nextCheckAt && "test"; } };
    expect(run(prepareCaptureExperiment, input).error).toBeUndefined();
    expect(reads).toBeGreaterThan(1);
  });
  it("uses the original inherited actor and the live policy", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "capture-policy-"));
    const store = new GlobalPolicyStore(path.join(directory, "policies.json"));
    const unmount = mountGlobalPolicies(store);
    registerMonitorKind("external_service");
    const inheritedActor = Object.assign(Object.create({ type: "agent" }), { agentId: "a" }) as typeof agent;
    const input = { nextCheckAt: future, kind: "external_service", serviceName: "github-ci", notes: "wait" };
    try {
      for (const fn of [prepareIssueMonitorUpdate, prepareCaptureExperiment]) expect(run(fn, input, inheritedActor).error?.message).toContain("github_pr_checks");
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: false, actor: { type: "user", id: "admin" } });
      for (const fn of [prepareIssueMonitorUpdate, prepareCaptureExperiment]) expect(run(fn, input, inheritedActor).error).toBeUndefined();
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      for (const fn of [prepareIssueMonitorUpdate, prepareCaptureExperiment]) expect(run(fn, input, inheritedActor).error?.message).toContain("github_pr_checks");
    } finally {
      unmount();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("characterizes a dynamic CI service name with the policy enabled", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "capture-dynamic-policy-"));
    const store = new GlobalPolicyStore(path.join(directory, "policies.json"));
    const unmount = mountGlobalPolicies(store);
    function make() {
      let reads = 0;
      return { nextCheckAt: future, kind: "external_service", get serviceName() { return ++reads === 1 ? "ordinary" : "github-ci"; }, notes: "wait" };
    }
    try {
      registerMonitorKind("external_service");
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      for (const actor of [board, agent]) {
        const reference = run(prepareIssueMonitorUpdate, make(), actor);
        const candidate = run(prepareCaptureExperiment, make(), actor);
        expect(candidate).toEqual(reference);
        expect(candidate.value?.executionPolicy).toMatchObject({ monitor: { serviceName: actor.type === "agent" ? "github-ci" : "ordinary" } });
      }
    } finally {
      unmount();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("exposes coercion differences for an out-of-contract date object", () => {
    function make() {
      let propertyReads = 0;
      let coercions = 0;
      const date = { toString() { return ++coercions === 1 ? future : "2025-01-01T00:00:00.000Z"; } };
      return { get nextCheckAt() { return ++propertyReads === 1 ? date : "2026-01-01T05:00:00.000Z"; }, notes: "test" };
    }
    for (const actor of [board, agent]) {
      const reference = run(prepareIssueMonitorUpdate, make(), actor);
      const candidate = run(prepareCaptureExperiment, make(), actor);
      expect(reference.value?.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T05:00:00.000Z" } });
      if (actor.type === "board") expect(candidate.error?.message).toBe("Invalid execution policy");
      else expect(candidate.value?.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T01:00:00.000Z" } });
    }
  });
  it("rejects a date frozen to a different value by the original actor", () => {
    function make(type: "board" | "agent") {
      const input = { nextCheckAt: future, notes: "test" };
      const actor = { get type() {
        Object.defineProperty(input, "nextCheckAt", { value: "2026-01-01T05:00:00.000Z", writable: false, configurable: false });
        return type;
      }, agentId: "a" } as typeof agent;
      return { input, actor };
    }
    for (const type of ["board", "agent"] as const) {
      const reference = make(type), candidate = make(type);
      expect(run(prepareIssueMonitorUpdate, reference.input, reference.actor).value?.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T05:00:00.000Z" } });
      expect(run(prepareCaptureExperiment, candidate.input, candidate.actor).error).toMatchObject({ status: 422, message: "Monitor nextCheckAt changed incompatibly after capture" });
    }
  });
  it("rejects a date frozen by the enabled CI guard", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "capture-frozen-guard-"));
    const store = new GlobalPolicyStore(path.join(directory, "policies.json"));
    const unmount = mountGlobalPolicies(store);
    function make() {
      const input = { nextCheckAt: future, kind: "external_service", serviceName: "ordinary", get notes() {
        Object.defineProperty(input, "nextCheckAt", { value: "2026-01-01T05:00:00.000Z", writable: false, configurable: false });
        return "ordinary";
      } };
      return input;
    }
    try {
      registerMonitorKind("external_service");
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      expect(run(prepareIssueMonitorUpdate, make(), agent).value?.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T05:00:00.000Z" } });
      expect(run(prepareCaptureExperiment, make(), agent).error).toMatchObject({ status: 422, message: "Monitor nextCheckAt changed incompatibly after capture" });
    } finally {
      unmount();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("matches for a non-writable non-configurable date", () => {
    function make() {
      const input = { nextCheckAt: future, notes: "test" };
      Object.defineProperty(input, "nextCheckAt", { value: future, writable: false, configurable: false, enumerable: true });
      return input;
    }
    for (const actor of [board, agent]) expect(run(prepareCaptureExperiment, make(), actor)).toEqual(run(prepareIssueMonitorUpdate, make(), actor));
  });
  it("preserves source identity for inherited accessors", () => {
    function make() {
      const value = Object.create({ get notes() { return this === value ? "source" : "other"; } });
      value.nextCheckAt = future;
      return value;
    }
    for (const actor of [board, agent]) expect(run(prepareCaptureExperiment, make(), actor)).toEqual(run(prepareIssueMonitorUpdate, make(), actor));
  });
});
