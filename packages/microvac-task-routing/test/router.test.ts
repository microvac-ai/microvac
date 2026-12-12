import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskRouter, type TaskRoutingPort } from "../src/router.js";
import type { Agent, Task } from "../src/routing.js";

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    companyId: "c1",
    identifier: "MON-1",
    title: "Fix the login page",
    description: null,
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

const agents: Agent[] = [
  { id: "kaito", name: "Kaito", title: "Engineer", capabilities: "Code", status: "idle", model: null, effort: null },
  { id: "haruki", name: "Haruki", title: "Chief of Staff", capabilities: "Triage", status: "idle", model: null, effort: null },
  { id: "mika", name: "Mika", title: "Designer", capabilities: "Design", status: "error", model: null, effort: null },
];

function makePort(overrides: Record<string, unknown> = {}) {
  const current = { task: task() };
  const defaults = {
    companies: vi.fn(async () => ["c1"]),
    settings: vi.fn(async () => ({ enabled: true, allowlist: [{ model: "claude-opus-5-5", effort: "high" }] })),
    task: vi.fn(async () => current.task),
    eligibleTaskIds: vi.fn(async () => ["t1"]),
    ancestorProjectId: vi.fn(async () => null),
    lastUnassignedAgentId: vi.fn(async () => null),
    refusedAgentIds: vi.fn(async () => [] as string[]),
    routedBefore: vi.fn(async () => false),
    pendingCard: vi.fn(async () => false),
    agents: vi.fn(async () => agents),
    projects: vi.fn(async () => [{ id: "p1", name: "Site", description: null }]),
    decide: vi.fn(async () => ({
      status: "succeeded" as const,
      invocationId: "inv1",
      answers: {
        assignee: { type: "choice", choice: "kaito", probabilities: { kaito: 0.85, haruki: 0.1, mika: 0.05 } },
        project: { type: "choice", choice: "p1", probabilities: { p1: 0.9, none: 0.1 } },
        runSettings: { type: "choice", choice: "claude-opus-5-5@high", probabilities: { "claude-opus-5-5@high": 0.8, keep: 0.2 } },
      },
    })),
    apply: vi.fn(async () => true),
    postCard: vi.fn(async () => "card1"),
    card: vi.fn(async () => null),
    hesitation: vi.fn(async () => null),
    log: vi.fn(async () => undefined),
  };
  const port = { ...defaults, ...overrides } as unknown as { [K in keyof typeof defaults]: ReturnType<typeof vi.fn> } & TaskRoutingPort;
  return { port, current };
}

describe("TaskRouter.route", () => {
  it("applies assignee, project and run settings in one update with an English comment", async () => {
    const { port } = makePort();
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.apply).toHaveBeenCalledTimes(1);
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "kaito", projectId: "p1", adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high" } },
      expect.objectContaining({
        action: "task_routing.applied",
        comment: "Routed to Kaito (85 %, next: Haruki 10 %) · project Site · claude-opus-5-5 · high",
      }),
    );
  });

  it("does nothing for a company with routing off", async () => {
    const { port } = makePort({ settings: vi.fn(async () => ({ enabled: false })) });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("skipped");
    expect(port.decide).not.toHaveBeenCalled();
  });

  it("does not send the task back to the agent that gave it back", async () => {
    const { port } = makePort({ lastUnassignedAgentId: vi.fn(async () => "kaito") });
    await new TaskRouter(port).route("c1", "t1");
    const request = port.decide.mock.calls.at(-1)![2] as { questions: { assignee: { criteria: Record<string, string> } } };
    expect(Object.keys(request.questions.assignee.criteria)).toEqual(["haruki", "mika"]);
  });

  it("posts a top 3 decision card on hesitation and logs it", async () => {
    const { port, current } = makePort({
      decide: vi.fn(async () => ({
        status: "succeeded" as const,
        invocationId: "inv2",
        answers: {
          assignee: { type: "choice", choice: "kaito", probabilities: { kaito: 0.5, haruki: 0.4, mika: 0.1 } },
          project: { type: "choice", choice: "none", probabilities: { none: 0.9 } },
          runSettings: { type: "choice", choice: "keep", probabilities: { keep: 0.9 } },
        },
      })),
    });
    current.task = task({ description: "Repair the broken sign-in form.", projectId: "p1" });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("hesitated");
    expect(port.apply).not.toHaveBeenCalled();
    const card = port.postCard.mock.calls[0]![2] as { idempotencyKey: string; payload: { questions: { prompt: string; helpText: string; options: { id: string; label: string; description?: string }[] }[] } };
    expect(card.idempotencyKey).toBe("task-routing:t1:inv2");
    expect(card.payload.questions[0]!.prompt).toContain("[MON-1](/issues/MON-1)");
    expect(card.payload.questions[0]!.prompt).toContain("Fix the login page");
    expect(card.payload.questions[0]!.helpText).toContain("Repair the broken sign-in form.");
    expect(card.payload.questions[0]!.helpText).toContain("Site");
    expect(card.payload.questions[0]!.options[0]!.description).toBe("Engineer");
    expect(card.payload.questions[0]!.options.map((option) => option.label)).toEqual(["Kaito (50 %)", "Haruki (40 %)", "Mika (10 %)"]);
    expect(port.log).toHaveBeenCalledWith("c1", "t1", "task_routing.hesitated", expect.objectContaining({ interactionId: "card1", policy: "decision-card" }));
  });

  it("assigns the fallback agent on hesitation when the company says so", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, hesitation: "fallback-agent", fallbackAgentId: "haruki", projectRouting: false })),
      decide: vi.fn(async () => ({
        status: "succeeded" as const,
        invocationId: "inv3",
        answers: { assignee: { type: "choice", choice: "kaito", probabilities: { kaito: 0.5, haruki: 0.45 } } },
      })),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "haruki" },
      expect.objectContaining({ action: "task_routing.hesitated", comment: "Routed to Haruki (fallback: no confident match)" }),
    );
  });

  it("leaves the task for the next sweep when the decision model is unavailable", async () => {
    const { port } = makePort({ decide: vi.fn(async () => ({ status: "unavailable" as const, reason: "not_configured" })) });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("unavailable");
    expect(port.log).not.toHaveBeenCalled();
  });

  it("logs a failed decision without assigning", async () => {
    const { port } = makePort({ decide: vi.fn(async () => ({ status: "failed" as const, invocationId: "inv4", errorCode: "timeout" })) });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("failed");
    expect(port.log).toHaveBeenCalledWith("c1", "t1", "task_routing.failed", { reason: "timeout", invocationId: "inv4" });
    expect(port.apply).not.toHaveBeenCalled();
  });

  it("gives a subtask its nearest ancestor's project without the decider", async () => {
    const { port, current } = makePort({ settings: vi.fn(async () => ({ enabled: true })) });
    current.task = task({ parentId: "root" });
    port.ancestorProjectId.mockResolvedValue("p9" as never);
    port.apply.mockImplementation(async () => {
      current.task = { ...current.task, projectId: "p9" };
      return true;
    });
    await new TaskRouter(port).route("c1", "t1");
    expect(port.apply.mock.calls[0]).toEqual(["c1", "t1", { projectId: "p9" }, expect.objectContaining({ comment: null })]);
    const request = port.decide.mock.calls[0]![2] as { questions: Record<string, unknown> };
    expect(Object.keys(request.questions)).toEqual(["assignee"]);
  });

  it("asks only the project of an assigned root task", async () => {
    const { port, current } = makePort();
    current.task = task({ assigneeUserId: "u1" });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.apply).toHaveBeenCalledWith("c1", "t1", { projectId: "p1" }, expect.objectContaining({ comment: "Routed to project Site" }));
  });

  it("assigns the only candidate without asking who", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, projectRouting: false })),
      agents: vi.fn(async () => [agents[0]!]),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.decide).not.toHaveBeenCalled();
    expect(port.apply).toHaveBeenCalledWith("c1", "t1", { assigneeAgentId: "kaito" }, expect.anything());
  });

  it("routes a task once at a time", async () => {
    let release!: () => void;
    const { port } = makePort({
      decide: vi.fn(
        () =>
          new Promise<never>((resolve) => {
            release = () => resolve({ status: "unavailable", reason: "x" } as never);
          }),
      ),
    });
    const router = new TaskRouter(port);
    const first = router.route("c1", "t1");
    await vi.waitFor(() => expect(port.decide).toHaveBeenCalled());
    expect(await router.route("c1", "t1")).toBe("skipped");
    release();
    await first;
  });
});

describe("TaskRouter with reserved projects (ADR 0021)", () => {
  const reserved = { enabled: true, reservations: { kaito: ["nefald"] } };
  const confident = (choice: string, project = "none") =>
    vi.fn(async () => ({
      status: "succeeded" as const,
      invocationId: "inv9",
      answers: {
        assignee: { type: "choice", choice, probabilities: { [choice]: 0.9 } },
        project: { type: "choice", choice: project, probabilities: { [project]: 0.9 } },
      },
    }));

  it("drops an agent reserved elsewhere and sends the task's project as authoritative", async () => {
    const { port, current } = makePort({
      settings: vi.fn(async () => reserved),
      projects: vi.fn(async () => [{ id: "microvac", name: "Microvac", description: "Control plane" }]),
      decide: confident("haruki"),
    });
    current.task = task({ projectId: "microvac" });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    const request = port.decide.mock.calls[0]![2] as { state: Record<string, unknown>; questions: { assignee: { criteria: Record<string, string> } } };
    expect(Object.keys(request.questions.assignee.criteria)).toEqual(["haruki", "mika"]);
    expect(request.state.project).toEqual({ name: "Microvac", description: "Control plane" });
  });

  it("never offers a reserved agent a task left without project (ADR 0025)", async () => {
    const { port } = makePort({ settings: vi.fn(async () => reserved), decide: confident("haruki") });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    const request = port.decide.mock.calls.at(-1)![2] as { questions: { assignee: { criteria: Record<string, string> } } };
    expect(Object.keys(request.questions.assignee.criteria)).toEqual(["haruki", "mika"]);
    expect(port.apply).toHaveBeenCalledWith("c1", "t1", { assigneeAgentId: "haruki" }, expect.anything());
  });

  it("asks everything in one call in the one-call order", async () => {
    const { port } = makePort({ settings: vi.fn(async () => ({ ...reserved, decisionOrder: "together" })), decide: confident("haruki") });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.decide).toHaveBeenCalledTimes(1);
    const request = port.decide.mock.calls[0]![2] as { questions: Record<string, { criteria: Record<string, string> }> };
    expect(Object.keys(request.questions).sort()).toEqual(["assignee", "project"]);
    expect(Object.keys(request.questions.assignee!.criteria)).toEqual(["haruki", "mika"]);
  });

  it("does not check consistency with the switch off", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ ...reserved, reservedProjects: false })),
      projects: vi.fn(async () => [{ id: "microvac", name: "Microvac", description: null }]),
      decide: confident("kaito", "microvac"),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
  });

  it("excludes every agent that refused the task", async () => {
    const { port } = makePort({ refusedAgentIds: vi.fn(async () => ["mika"]), lastUnassignedAgentId: vi.fn(async () => "mika") });
    await new TaskRouter(port).route("c1", "t1");
    const request = port.decide.mock.calls.at(-1)![2] as { questions: { assignee: { criteria: Record<string, string> } } };
    expect(Object.keys(request.questions.assignee.criteria)).toEqual(["kaito", "haruki"]);
  });

  it("turns the second refusal into a hesitation, even when the decider is sure", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, projectRouting: false })),
      refusedAgentIds: vi.fn(async () => ["mika", "haruki"]),
      agents: vi.fn(async () => [...agents, { id: "takumi", name: "Takumi", title: null, capabilities: "Code", status: "idle", model: null, effort: null }]),
      decide: confident("kaito"),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("hesitated");
    expect(port.apply).not.toHaveBeenCalled();
    expect(port.log).toHaveBeenCalledWith("c1", "t1", "task_routing.hesitated", expect.objectContaining({ reason: "refused_twice", policy: "decision-card" }));
  });

  it("does not use a fallback agent that refused the task", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, projectRouting: false, hesitation: "fallback-agent", fallbackAgentId: "haruki" })),
      refusedAgentIds: vi.fn(async () => ["haruki", "mika"]),
      agents: vi.fn(async () => [...agents, { id: "takumi", name: "Takumi", title: null, capabilities: "Code", status: "idle", model: null, effort: null }]),
      decide: confident("kaito"),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("hesitated");
    expect(port.postCard).toHaveBeenCalled();
  });

  it("uses the fallback agent on a second refusal when it did not refuse", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, projectRouting: false, hesitation: "fallback-agent", fallbackAgentId: "haruki" })),
      refusedAgentIds: vi.fn(async () => ["kaito", "mika"]),
      agents: vi.fn(async () => [...agents, { id: "takumi", name: "Takumi", title: null, capabilities: "Code", status: "idle", model: null, effort: null }]),
      decide: confident("takumi"),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "haruki" },
      expect.objectContaining({ action: "task_routing.hesitated", details: expect.objectContaining({ reason: "refused_twice" }) }),
    );
  });
});

describe("TaskRouter decision order: project first, then agent (ADR 0025)", () => {
  const projects = [
    { id: "site", name: "Site", description: "The public site" },
    { id: "nefald", name: "Nefald", description: "Minecraft server" },
  ];
  const twoCalls = (project: { choice: string; probabilities: Record<string, number> }, assignee: { choice: string; probabilities: Record<string, number> }) =>
    vi
      .fn()
      .mockResolvedValueOnce({ status: "succeeded", invocationId: "invP", answers: { project: { type: "choice", ...project } } })
      .mockResolvedValueOnce({ status: "succeeded", invocationId: "invA", answers: { assignee: { type: "choice", ...assignee } } });

  it("chooses the project first, then the agent among that project's candidates, in one update", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, reservations: { kaito: ["nefald"] } })),
      projects: vi.fn(async () => projects),
      decide: twoCalls({ choice: "nefald", probabilities: { nefald: 0.9, site: 0.05, none: 0.05 } }, { choice: "kaito", probabilities: { kaito: 0.8, haruki: 0.1, mika: 0.1 } }),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.decide).toHaveBeenCalledTimes(2);
    const first = port.decide.mock.calls[0]![2] as { questions: Record<string, unknown> };
    expect(Object.keys(first.questions)).toEqual(["project"]);
    const second = port.decide.mock.calls[1]![2] as { state: Record<string, unknown>; questions: { assignee: { criteria: Record<string, string>; instructions: string } } };
    expect(Object.keys(second.questions)).toEqual(["assignee"]);
    expect(Object.keys(second.questions.assignee.criteria)).toEqual(["kaito", "haruki", "mika"]);
    expect(second.state.project).toEqual({ name: "Nefald", description: "Minecraft server" });
    expect(second.questions.assignee.instructions).toMatch(/project is authoritative/);
    expect(port.apply).toHaveBeenCalledTimes(1);
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { projectId: "nefald", assigneeAgentId: "kaito" },
      expect.objectContaining({
        action: "task_routing.applied",
        details: expect.objectContaining({ projectInvocationId: "invP", invocationId: "invA", projectId: "nefald", agentId: "kaito" }),
      }),
    );
  });

  it("drops agents reserved to other projects after the project choice", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, reservations: { kaito: ["nefald"] } })),
      projects: vi.fn(async () => projects),
      decide: twoCalls({ choice: "site", probabilities: { site: 0.9, nefald: 0.05, none: 0.05 } }, { choice: "haruki", probabilities: { haruki: 0.9, mika: 0.1 } }),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    const second = port.decide.mock.calls[1]![2] as { questions: { assignee: { criteria: Record<string, string> } } };
    expect(Object.keys(second.questions.assignee.criteria)).toEqual(["haruki", "mika"]);
    expect(port.apply).toHaveBeenCalledWith("c1", "t1", { projectId: "site", assigneeAgentId: "haruki" }, expect.anything());
  });

  it("goes on without project when the project answer hesitates, and without reserved agents", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, reservations: { kaito: ["nefald"] } })),
      projects: vi.fn(async () => projects),
      decide: twoCalls({ choice: "site", probabilities: { site: 0.5, nefald: 0.4, none: 0.1 } }, { choice: "haruki", probabilities: { haruki: 0.9, mika: 0.1 } }),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    const second = port.decide.mock.calls[1]![2] as { state: Record<string, unknown>; questions: { assignee: { criteria: Record<string, string> } } };
    expect(second.state).not.toHaveProperty("project");
    expect(Object.keys(second.questions.assignee.criteria)).toEqual(["haruki", "mika"]);
    expect(port.apply).toHaveBeenCalledWith("c1", "t1", { assigneeAgentId: "haruki" }, expect.anything());
  });

  it("asks the run settings with the agent, in the second call", async () => {
    const { port } = makePort();
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    const [first, second] = port.decide.mock.calls.map((call) => Object.keys((call[2] as { questions: Record<string, unknown> }).questions));
    expect(first).toEqual(["project"]);
    expect(second).toEqual(["assignee", "runSettings"]);
  });

  it("assigns the only candidate of the chosen project without a second call", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true, reservations: { kaito: ["nefald"], haruki: ["site"], mika: ["site"] } })),
      projects: vi.fn(async () => projects),
      decide: twoCalls({ choice: "nefald", probabilities: { nefald: 0.95, site: 0.05 } }, { choice: "kaito", probabilities: { kaito: 1 } }),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.decide).toHaveBeenCalledTimes(1);
    expect(port.apply).toHaveBeenCalledWith("c1", "t1", { projectId: "nefald", assigneeAgentId: "kaito" }, expect.anything());
  });

  it("logs a failed project call without asking the agent", async () => {
    const { port } = makePort({
      projects: vi.fn(async () => projects),
      decide: vi.fn(async () => ({ status: "failed" as const, invocationId: "invP", errorCode: "timeout" })),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("failed");
    expect(port.decide).toHaveBeenCalledTimes(1);
    expect(port.log).toHaveBeenCalledWith("c1", "t1", "task_routing.failed", { reason: "timeout", invocationId: "invP" });
  });

  it("posts the hesitation card with the agent call's invocation", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => ({ enabled: true })),
      projects: vi.fn(async () => projects),
      decide: twoCalls({ choice: "site", probabilities: { site: 0.9, none: 0.1 } }, { choice: "kaito", probabilities: { kaito: 0.5, haruki: 0.4, mika: 0.1 } }),
    });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("hesitated");
    const card = port.postCard.mock.calls[0]![2] as { idempotencyKey: string };
    expect(card.idempotencyKey).toBe("task-routing:t1:invA");
    expect(port.log).toHaveBeenCalledWith("c1", "t1", "task_routing.hesitated", expect.objectContaining({ projectId: "site", policy: "decision-card" }));
  });
});

describe("TaskRouter events and sweep", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("schedules a routing on task creation and routing-relevant updates only", async () => {
    const { port } = makePort();
    const router = new TaskRouter(port, { debounceMs: 10 });
    const route = vi.spyOn(router, "route");
    router.handleEvent({ companyId: "c1", type: "activity.logged", payload: { action: "issue.created", entityType: "issue", entityId: "t1" } });
    router.handleEvent({ companyId: "c1", type: "activity.logged", payload: { action: "issue.updated", entityType: "issue", entityId: "t2", details: { title: "x" } } });
    router.handleEvent({ companyId: "c1", type: "activity.logged", payload: { action: "issue.updated", entityType: "issue", entityId: "t3", details: { status: "todo" } } });
    router.handleEvent({ companyId: "c1", type: "heartbeat.run.status", payload: { entityType: "issue", entityId: "t4" } });
    router.handleEvent({ companyId: "c1", type: "activity.logged", payload: { action: "issue.released", entityType: "issue", entityId: "t5" } });
    await vi.advanceTimersByTimeAsync(20);
    expect(route.mock.calls.map((call) => call[1])).toEqual(["t1", "t3", "t5"]);
    router.stop();
  });

  it("applies an answered routing card", async () => {
    const { port } = makePort({
      card: vi.fn(async () => ({ issueId: "t1", idempotencyKey: "task-routing:t1:inv2", answers: [{ questionId: "assignee", optionIds: ["haruki"] }] })),
      hesitation: vi.fn(async () => ({ adapterConfig: { model: "m" } })),
    });
    const router = new TaskRouter(port);
    expect(await router.answer("c1", "card1")).toBe("applied");
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "haruki", adapterConfig: { model: "m" } },
      expect.objectContaining({ comment: "Routed to Haruki (chosen on the decision card) · m" }),
    );
  });

  it("ignores cards it did not post", async () => {
    const { port } = makePort({ card: vi.fn(async () => ({ issueId: "t1", idempotencyKey: "other", answers: [] })) });
    expect(await new TaskRouter(port).answer("c1", "x")).toBe("skipped");
  });

  it("sweeps enabled companies and stops a company at the first unavailable decision", async () => {
    const { port } = makePort({
      eligibleTaskIds: vi.fn(async () => ["t1", "t2"]),
      decide: vi.fn(async () => ({ status: "unavailable" as const, reason: "not_configured" })),
    });
    await new TaskRouter(port).sweep();
    expect(port.decide).toHaveBeenCalledTimes(1);
  });
});

describe("TaskRouter run settings (MON-1368)", () => {
  const fleet: Agent[] = [
    { id: "kaito", name: "Kaito", title: null, capabilities: "Code", status: "idle", model: "claude-sonnet-5", effort: "medium", provider: "anthropic" },
    { id: "rei", name: "Rei", title: null, capabilities: "Ops", status: "idle", model: "claude-opus-5-5", effort: "medium", provider: "anthropic" },
  ];
  const companySettings = {
    enabled: true,
    projectRouting: false,
    pinnedModelAgentIds: ["rei"],
    allowlist: [
      { model: "claude-haiku-5-5", effort: "low", provider: "anthropic" },
      { model: "gpt-6.1-terra", effort: "medium", provider: "openai-codex" },
      { model: "claude-opus-5-5", effort: "high", provider: "anthropic" },
    ],
  };
  function decided(agentId: string, runSettings: string) {
    return vi.fn(async () => ({
      status: "succeeded" as const,
      invocationId: "inv",
      answers: {
        assignee: { type: "choice", choice: agentId, probabilities: { [agentId]: 0.95 } },
        runSettings: { type: "choice", choice: runSettings, probabilities: { [runSettings]: 0.9 } },
      },
    }));
  }
  function routerPort(agentId: string, runSettings: string) {
    return makePort({ settings: vi.fn(async () => companySettings), agents: vi.fn(async () => fleet), decide: decided(agentId, runSettings) }).port;
  }

  it("sends a simple task to a cheaper model than a design task, and says which", async () => {
    const simple = routerPort("kaito", "claude-haiku-5-5@low");
    await new TaskRouter(simple, { usage: async () => ({ anthropic: 40 }) }).route("c1", "t1");
    expect(simple.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "kaito", adapterConfig: { model: "claude-haiku-5-5", reasoningEffort: "low", provider: "anthropic" } },
      expect.objectContaining({
        comment: "Routed to Kaito (95 %) · claude-haiku-5-5 · low",
        details: expect.objectContaining({ runSettings: { model: "claude-haiku-5-5", effort: "low", source: "decider" } }),
      }),
    );
    const design = routerPort("kaito", "claude-opus-5-5@high");
    await new TaskRouter(design, { usage: async () => ({ anthropic: 40 }) }).route("c1", "t1");
    expect(design.apply.mock.calls[0]![2]).toMatchObject({ adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high" } });
  });

  it("names the agent's own model when it keeps it", async () => {
    const port = routerPort("kaito", "keep");
    await new TaskRouter(port).route("c1", "t1");
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "kaito" },
      expect.objectContaining({ comment: "Routed to Kaito (95 %) · claude-sonnet-5 · medium (agent's model)" }),
    );
  });

  it("goes to Codex instead of a Claude model over its quota, and reads only the providers in play", async () => {
    const port = routerPort("kaito", "claude-opus-5-5@high");
    const usage = vi.fn(async () => ({ anthropic: 94, "openai-codex": 3 }));
    await new TaskRouter(port, { usage }).route("c1", "t1");
    expect(usage).toHaveBeenCalledWith(["anthropic", "openai-codex"]);
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "kaito", adapterConfig: { model: "gpt-6.1-terra", reasoningEffort: "medium", provider: "openai-codex" } },
      expect.objectContaining({ comment: "Routed to Kaito (95 %) · gpt-6.1-terra · medium (anthropic quota at 94 %)" }),
    );
  });

  it("never changes the model of an agent whose model is fixed", async () => {
    const port = routerPort("rei", "claude-haiku-5-5@low");
    await new TaskRouter(port, { usage: async () => ({ anthropic: 99 }) }).route("c1", "t1");
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "rei" },
      expect.objectContaining({ comment: "Routed to Rei (95 %) · claude-opus-5-5 · medium (agent's fixed model)" }),
    );
  });

  it("keeps routing when the quota cannot be read", async () => {
    const port = routerPort("kaito", "claude-opus-5-5@high");
    await new TaskRouter(port, { usage: async () => { throw new Error("down"); }, logger: { warn: vi.fn() } }).route("c1", "t1");
    expect(port.apply.mock.calls[0]![2]).toMatchObject({ adapterConfig: { model: "claude-opus-5-5" } });
  });

  it("drops the card's run settings when the chosen agent's model is fixed", async () => {
    const { port } = makePort({
      settings: vi.fn(async () => companySettings),
      agents: vi.fn(async () => fleet),
      card: vi.fn(async () => ({ issueId: "t1", idempotencyKey: "task-routing:t1:inv2", answers: [{ questionId: "assignee", optionIds: ["rei"] }] })),
      hesitation: vi.fn(async () => ({ adapterConfig: { model: "claude-haiku-5-5", reasoningEffort: "low" } })),
    });
    await new TaskRouter(port).answer("c1", "card1");
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { assigneeAgentId: "rei" },
      expect.objectContaining({ comment: "Routed to Rei (chosen on the decision card) · claude-opus-5-5 · medium (agent's fixed model)" }),
    );
  });
});

describe("TaskRouter on a task created already assigned (MON-1664)", () => {
  const fleet: Agent[] = [
    { id: "kaito", name: "Kaito", title: null, capabilities: "Code", status: "idle", model: "claude-sonnet-5", effort: "medium", provider: "anthropic" },
    { id: "rei", name: "Rei", title: null, capabilities: "Ops", status: "idle", model: "claude-opus-5-5", effort: "medium", provider: "anthropic" },
  ];
  const companySettings = {
    enabled: true,
    projectRouting: false,
    pinnedModelAgentIds: ["rei"],
    allowlist: [
      { model: "claude-haiku-5-5", effort: "low", provider: "anthropic" },
      { model: "gpt-6-luna", effort: "medium", provider: "openai-codex", agentIds: ["rei"] },
      { model: "claude-opus-5-5", effort: "high", provider: "anthropic" },
    ],
  };
  function assignedPort(runSettings: string, taskOverrides: Partial<Task> = {}, overrides: Record<string, unknown> = {}) {
    const made = makePort({
      settings: vi.fn(async () => companySettings),
      agents: vi.fn(async () => fleet),
      decide: vi.fn(async () => ({
        status: "succeeded" as const,
        invocationId: "inv",
        answers: { runSettings: { type: "choice", choice: runSettings, probabilities: { [runSettings]: 0.9 } } },
      })),
      ...overrides,
    });
    made.current.task = task({ assigneeAgentId: "kaito", ...taskOverrides });
    return made.port;
  }

  it("chooses the model of an assigned task without run settings, never its agent, with a model-only request", async () => {
    const port = assignedPort("claude-haiku-5-5@low");
    expect(await new TaskRouter(port, { usage: async () => ({ anthropic: 40 }) }).route("c1", "t1")).toBe("applied");
    const request = port.decide.mock.calls[0]![2] as { questions: Record<string, { criteria: Record<string, string> }> };
    expect(Object.keys(request.questions)).toEqual(["runSettings"]);
    // The allowlist filtered for the assignee: an entry reserved to another agent is not offered; keeping the model is.
    expect(Object.keys(request.questions.runSettings!.criteria)).toEqual(["claude-haiku-5-5@low", "claude-opus-5-5@high", "keep"]);
    expect(port.agents).toHaveBeenCalled();
    expect(port.refusedAgentIds).not.toHaveBeenCalled();
    expect(port.apply).toHaveBeenCalledTimes(1);
    const [, , patch, trace] = port.apply.mock.calls[0]!;
    expect(patch).toEqual({ adapterConfig: { model: "claude-haiku-5-5", reasoningEffort: "low", provider: "anthropic" }, runSettingsFor: "kaito" });
    expect(patch).not.toHaveProperty("assigneeAgentId");
    expect(trace).toMatchObject({
      action: "task_routing.applied",
      comment: "Run settings chosen by task routing: claude-haiku-5-5 · low",
      details: { invocationId: "inv", runSettingsFor: "kaito", runSettings: { model: "claude-haiku-5-5", effort: "low", source: "decider" } },
    });
    expect(trace.details).not.toHaveProperty("agentId");
  });

  it("keeps the agent's model with only a trace, so the task is never asked again", async () => {
    const port = assignedPort("keep");
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("applied");
    expect(port.apply).not.toHaveBeenCalled();
    expect(port.log).toHaveBeenCalledWith("c1", "t1", "task_routing.applied", expect.objectContaining({
      runSettingsFor: "kaito",
      runSettings: { model: "claude-sonnet-5", effort: "medium", source: "agent" },
    }));
  });

  it("guards the quota of the assignee's providers only", async () => {
    const port = assignedPort("claude-opus-5-5@high");
    const usage = vi.fn(async () => ({ anthropic: 95 }));
    await new TaskRouter(port, { usage }).route("c1", "t1");
    expect(usage).toHaveBeenCalledWith(["anthropic", "openai-codex"]);
    // Every entry this agent may use is on a low provider and so is its own: cheapest rescue.
    expect(port.apply.mock.calls[0]![2]).toMatchObject({ adapterConfig: { model: "gpt-6-luna" }, runSettingsFor: "kaito" });
  });

  it("leaves run settings set by a human, the creating agent or a task mode untouched", async () => {
    const port = assignedPort("claude-haiku-5-5@low", { runSettingsSetByHuman: true });
    expect(await new TaskRouter(port).route("c1", "t1")).toBe("skipped");
    expect(port.decide).not.toHaveBeenCalled();
    expect(port.apply).not.toHaveBeenCalled();
    expect(port.log).not.toHaveBeenCalled();
  });

  it("never touches an agent whose model is fixed, a chat, a started, backlog or routed task, or with the switch off", async () => {
    const cases: [Partial<Task>, Record<string, unknown>][] = [
      [{ assigneeAgentId: "rei" }, {}],
      [{ conversation: true }, {}],
      [{ started: true }, {}],
      [{ status: "backlog" }, {}],
      [{}, { routedBefore: vi.fn(async () => true) }],
      [{}, { settings: vi.fn(async () => ({ ...companySettings, routeModelForAssigned: false })) }],
      [{ assigneeUserId: "u1", assigneeAgentId: null }, {}],
    ];
    for (const [taskOverrides, overrides] of cases) {
      const port = assignedPort("claude-haiku-5-5@low", taskOverrides, overrides);
      expect(await new TaskRouter(port).route("c1", "t1")).toBe("skipped");
      expect(port.decide).not.toHaveBeenCalled();
      expect(port.apply).not.toHaveBeenCalled();
    }
  });

  it("asks the project and the model in one call for an assigned root task, and keeps the model on an inconsistent project", async () => {
    const both = vi.fn(async () => ({
      status: "succeeded" as const,
      invocationId: "inv",
      answers: {
        project: { type: "choice", choice: "p1", probabilities: { p1: 0.9, none: 0.1 } },
        runSettings: { type: "choice", choice: "claude-opus-5-5@high", probabilities: { "claude-opus-5-5@high": 0.9 } },
      },
    }));
    const settings = vi.fn(async () => ({ ...companySettings, projectRouting: true }));
    const port = assignedPort("unused", {}, { decide: both, settings });
    await new TaskRouter(port).route("c1", "t1");
    expect(port.decide).toHaveBeenCalledTimes(1);
    expect(port.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { projectId: "p1", adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high", provider: "anthropic" }, runSettingsFor: "kaito" },
      expect.objectContaining({ comment: "Routed to project Site · Run settings chosen by task routing: claude-opus-5-5 · high" }),
    );

    const reserved = vi.fn(async () => ({ ...companySettings, projectRouting: true, reservations: { kaito: ["p2"] } }));
    const inconsistent = assignedPort("unused", {}, { decide: both, settings: reserved });
    await new TaskRouter(inconsistent).route("c1", "t1");
    expect(inconsistent.apply).toHaveBeenCalledWith(
      "c1",
      "t1",
      { adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high", provider: "anthropic" }, runSettingsFor: "kaito" },
      expect.objectContaining({ details: expect.objectContaining({ project: { question: "project", reason: "inconsistent_project" } }) }),
    );
  });

  it("sweeps assigned tasks without run settings, but the fixed-model agents", async () => {
    const port = assignedPort("keep");
    await new TaskRouter(port).sweep();
    expect(port.eligibleTaskIds).toHaveBeenCalledWith("c1", 25, { modelForAssigned: { excludedAgentIds: ["rei"] } });
    const off = assignedPort("keep", {}, { settings: vi.fn(async () => ({ ...companySettings, routeModelForAssigned: false })) });
    await new TaskRouter(off).sweep();
    expect(off.eligibleTaskIds).toHaveBeenCalledWith("c1", 25, { modelForAssigned: null });
  });

  it("settles a created task before its wake, joining a routing under way", async () => {
    let release!: () => void;
    const port = assignedPort("keep", {}, {
      decide: vi.fn(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ status: "succeeded", invocationId: "inv", answers: { runSettings: { type: "choice", choice: "keep", probabilities: { keep: 1 } } } });
          }),
      ),
    });
    const router = new TaskRouter(port, { debounceMs: 60_000 });
    router.handleEvent({ companyId: "c1", type: "activity.logged", payload: { entityType: "issue", entityId: "t1", action: "issue.created" } });
    const first = router.route("c1", "t1");
    await vi.waitFor(() => expect(port.decide).toHaveBeenCalled());
    const settled = router.settle("c1", "t1");
    release();
    expect(await settled).toBe("applied");
    await first;
    // The debounced event routing was dropped: one decision only.
    expect(router.timers.size).toBe(0);
    expect(port.decide).toHaveBeenCalledTimes(1);
    router.stop();
  });
});
