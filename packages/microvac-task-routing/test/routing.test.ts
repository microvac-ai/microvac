import { describe, expect, it } from "vitest";
import {
  adapterConfigFor,
  buildRequest,
  byteLength,
  candidatesFor,
  isReservedElsewhere,
  isConfident,
  MAX_REQUEST_BYTES,
  normalizeSettings,
  questionsFor,
  readChoice,
  routedComment,
  type Agent,
  type Task,
} from "../src/routing.js";

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    companyId: "c1",
    identifier: "MON-1",
    title: "Fix the login page",
    description: "The login button does nothing.",
    status: "todo",
    assigneeAgentId: null,
    assigneeUserId: null,
    projectId: null,
    parentId: null,
    originKind: "manual",
    labels: [],
    hidden: false,
    runSettingsSetByHuman: false,
    ...overrides,
  };
}

function agent(id: string, overrides: Partial<Agent> = {}): Agent {
  return { id, name: id.toUpperCase(), title: null, capabilities: `${id} does things`, status: "idle", model: null, effort: null, ...overrides };
}

const enabled = normalizeSettings({ enabled: true, allowlist: [{ model: "claude-sonnet-5", effort: "low" }] });

describe("normalizeSettings", () => {
  it("fills defaults and drops malformed values", () => {
    expect(normalizeSettings(null)).toMatchObject({ enabled: false, minProbability: 0.7, minMargin: 0.15, hesitation: "decision-card", allowlist: [] });
    expect(normalizeSettings({ minProbability: 3, hesitation: "nope", allowlist: [{ model: " " }, { model: "m", effort: "" }] })).toMatchObject({
      minProbability: 0.7,
      hesitation: "decision-card",
      allowlist: [{ model: "m", effort: null }],
    });
  });
});

describe("questionsFor", () => {
  it("routes an unassigned todo root task: assignee, project and run settings", () => {
    expect(questionsFor(task(), { settings: enabled, alreadyTriedProject: false })).toEqual({ assignee: true, project: true, runSettings: true });
  });

  it("leaves backlog, routine runs, no-auto-route and hidden tasks alone", () => {
    const options = { settings: enabled, alreadyTriedProject: false };
    expect(questionsFor(task({ status: "backlog" }), options)).toBeNull();
    expect(questionsFor(task({ originKind: "routine_execution" }), options)).toBeNull();
    expect(questionsFor(task({ labels: ["No-Auto-Route"] }), options)).toBeNull();
    expect(questionsFor(task({ hidden: true }), options)).toBeNull();
  });

  it("asks only the project of an assigned root task, once", () => {
    expect(questionsFor(task({ assigneeUserId: "u1" }), { settings: enabled, alreadyTriedProject: false })).toEqual({
      assignee: false,
      project: true,
      runSettings: false,
    });
    expect(questionsFor(task({ assigneeAgentId: "a1" }), { settings: enabled, alreadyTriedProject: true })).toBeNull();
  });

  it("asks the run settings of a task assigned to an agent without any, once, never its agent (MON-1664)", () => {
    const withAllowlist = { ...enabled, allowlist: [{ model: "claude-haiku-5-5", effort: "low" }], pinnedModelAgentIds: ["rei"] };
    const options = { settings: withAllowlist, alreadyTriedProject: false };
    expect(questionsFor(task({ assigneeAgentId: "a1", parentId: "p" }), options)).toEqual({ assignee: false, project: false, runSettings: true });
    expect(questionsFor(task({ assigneeAgentId: "a1" }), options)).toEqual({ assignee: false, project: true, runSettings: true });
    expect(questionsFor(task({ assigneeAgentId: "a1", parentId: "p" }), { ...options, alreadyTriedProject: true })).toBeNull();
    for (const skipped of [
      { runSettingsSetByHuman: true },
      { conversation: true },
      { started: true },
      { assigneeAgentId: "rei" },
      { status: "backlog" },
    ]) {
      expect(questionsFor(task({ assigneeAgentId: "a1", parentId: "p", ...skipped }), options)).toBeNull();
    }
    expect(questionsFor(task({ assigneeAgentId: "a1", parentId: "p" }), { ...options, settings: { ...withAllowlist, routeModelForAssigned: false } })).toBeNull();
    expect(questionsFor(task({ assigneeAgentId: "a1", parentId: "p" }), { ...options, settings: { ...withAllowlist, allowlist: [] } })).toBeNull();
    expect(normalizeSettings({}).routeModelForAssigned).toBe(true);
    expect(normalizeSettings({ routeModelForAssigned: false }).routeModelForAssigned).toBe(false);
  });

  it("never asks the project of a subtask, nor run settings a human set", () => {
    expect(questionsFor(task({ parentId: "p", runSettingsSetByHuman: true }), { settings: enabled, alreadyTriedProject: false })).toEqual({
      assignee: true,
      project: false,
      runSettings: false,
    });
  });
});

describe("candidatesFor", () => {
  it("drops paused, terminated, pending approval and excluded agents, keeps agents in error", () => {
    const agents = ["paused", "terminated", "pending_approval", "error", "idle"].map((status) => agent(status, { status }));
    expect(candidatesFor(agents, ["idle"]).map((entry) => entry.id)).toEqual(["error"]);
  });
});

describe("buildRequest", () => {
  it("asks one choice question per decision with the routing cards", () => {
    const request = buildRequest({
      task: task(),
      questions: { assignee: true, project: true, runSettings: true },
      candidates: [agent("a"), agent("b", { title: "Engineer" })],
      projects: [{ id: "p1", name: "Site", description: "The website" }],
      allowlist: enabled.allowlist,
    });
    expect(Object.keys(request.questions)).toEqual(["assignee", "project", "runSettings"]);
    expect(request.questions.assignee?.criteria).toEqual({ a: "A. a does things", b: "B — Engineer. b does things" });
    expect(request.questions.project?.criteria).toEqual({ p1: "Site: The website", none: "No listed project matches this task." });
    expect(Object.keys(request.questions.runSettings?.criteria ?? {})).toEqual(["claude-sonnet-5@low", "keep"]);
  });

  it("keeps the request under the service limit with long routing cards", () => {
    const candidates = Array.from({ length: 20 }, (_, index) => agent(`a${index}`, { capabilities: "x".repeat(5000) }));
    const request = buildRequest({
      task: task({ description: "y".repeat(20_000) }),
      questions: { assignee: true, project: false, runSettings: false },
      candidates,
      projects: [],
      allowlist: [],
    });
    expect(byteLength(request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
  });
});

describe("readChoice and isConfident", () => {
  const options = ["a", "b", "c"];

  it("rejects an answer outside the options", () => {
    expect(readChoice({ type: "choice", choice: "z" }, options)).toBeNull();
    expect(readChoice(undefined, options)).toBeNull();
  });

  it("needs both the top probability and the margin", () => {
    const sure = readChoice({ type: "choice", choice: "a", probabilities: { a: 0.8, b: 0.1, c: 0.1 } }, options)!;
    const close = readChoice({ type: "choice", choice: "a", probabilities: { a: 0.75, b: 0.65 } }, options)!;
    const low = readChoice({ type: "choice", choice: "a", probabilities: { a: 0.6, b: 0.1 } }, options)!;
    const thresholds = { minProbability: 0.7, minMargin: 0.15 };
    expect(isConfident(sure, thresholds)).toBe(true);
    expect(isConfident(close, thresholds)).toBe(false);
    expect(isConfident(low, thresholds)).toBe(false);
    expect(sure.ranked.map((entry) => entry.key)).toEqual(["a", "b", "c"]);
  });

  it("falls back on the confidence without probabilities", () => {
    expect(readChoice({ type: "choice", choice: "b", confidence: 0.9 }, options)?.top).toBe(0.9);
  });
});

describe("trace", () => {
  it("writes the run settings the Hermes adapter reads", () => {
    expect(adapterConfigFor({ model: "m", effort: "high" })).toEqual({ model: "m", reasoningEffort: "high" });
    expect(adapterConfigFor({ model: "m", effort: null })).toEqual({ model: "m" });
  });

  it("writes a short English comment", () => {
    expect(
      routedComment({
        agent: { name: "Kaito", probability: 0.82 },
        next: { name: "Haruki", probability: 0.1 },
        project: "Site",
        model: "claude-opus-5-5 · high",
      }),
    ).toBe("Routed to Kaito (82 %, next: Haruki 10 %) · project Site · claude-opus-5-5 · high");
    expect(routedComment({ project: "Site" })).toBe("Routed to project Site");
  });
});

describe("reserved projects (ADR 0021)", () => {
  it("normalizes the switch (on by default) and the reservations", () => {
    expect(normalizeSettings(null)).toMatchObject({ reservedProjects: true, reservations: {} });
    expect(
      normalizeSettings({ reservedProjects: false, reservations: { kael: ["p1", " ", 3, "p1"], noa: [], bad: "p1" } }),
    ).toMatchObject({ reservedProjects: false, reservations: { kael: ["p1"] } });
  });

  it("normalizes the decision order: project first by default (ADR 0025)", () => {
    expect(normalizeSettings(null).decisionOrder).toBe("project-first");
    expect(normalizeSettings({ decisionOrder: "together" }).decisionOrder).toBe("together");
    expect(normalizeSettings({ decisionOrder: "agent-first" }).decisionOrder).toBe("project-first");
  });

  it("knows which agents are reserved elsewhere than a project", () => {
    const settings = normalizeSettings({ reservations: { kael: ["nefald"] } });
    expect(isReservedElsewhere("kael", "microvac", settings)).toBe(true);
    expect(isReservedElsewhere("kael", "nefald", settings)).toBe(false);
    expect(isReservedElsewhere("kael", null, settings)).toBe(false);
    expect(isReservedElsewhere("takumi", "microvac", settings)).toBe(false);
    expect(isReservedElsewhere("kael", "microvac", { ...settings, reservedProjects: false })).toBe(false);
  });

  it("drops agents reserved elsewhere from a project's candidates, and reserved agents without project (ADR 0025)", () => {
    const settings = normalizeSettings({ reservations: { kael: ["nefald"] } });
    const all = [agent("kael"), agent("takumi")];
    expect(candidatesFor(all, [], { projectId: "microvac", settings }).map((a) => a.id)).toEqual(["takumi"]);
    expect(candidatesFor(all, [], { projectId: "nefald", settings }).map((a) => a.id)).toEqual(["kael", "takumi"]);
    expect(candidatesFor(all, [], { projectId: null, settings }).map((a) => a.id)).toEqual(["takumi"]);
    expect(candidatesFor(all, [], { projectId: null, settings: { ...settings, reservedProjects: false } }).map((a) => a.id)).toEqual(["kael", "takumi"]);
  });

  it("sends the task's project to the decider and says it is authoritative", () => {
    const request = buildRequest({
      task: task({ projectId: "p1" }),
      questions: { assignee: true, project: false, runSettings: false },
      candidates: [agent("a"), agent("b")],
      projects: [],
      allowlist: [],
      project: { id: "p1", name: "Microvac", description: "The control plane" },
    });
    expect(request.state).toMatchObject({ project: { name: "Microvac", description: "The control plane" } });
    expect(request.questions.assignee?.instructions).toMatch(/project is authoritative/);
    const plain = buildRequest({ task: task(), questions: { assignee: true, project: false, runSettings: false }, candidates: [agent("a"), agent("b")], projects: [], allowlist: [] });
    expect(plain.state).not.toHaveProperty("project");
  });
});

describe("buildRequest with entries reserved to some agents", () => {
  const allowlist = [
    { model: "claude-sonnet-5", effort: "medium" },
    { model: "gpt-6-luna", effort: "medium", agentIds: ["a"] },
    { model: "gpt-6.1-terra", effort: "high", agentIds: ["z"] },
  ];

  it("names the agents a reserved entry serves and drops entries serving no candidate", () => {
    const request = buildRequest({
      task: task(),
      questions: { assignee: true, project: false, runSettings: true },
      candidates: [agent("a"), agent("b")],
      projects: [],
      allowlist,
    });
    const criteria = request.questions.runSettings?.criteria ?? {};
    expect(Object.keys(criteria)).toEqual(["claude-sonnet-5@medium", "gpt-6-luna@medium", "keep"]);
    expect(criteria["gpt-6-luna@medium"]).toContain("(only for A)");
    expect(criteria["claude-sonnet-5@medium"]).not.toContain("only for");
  });
});
