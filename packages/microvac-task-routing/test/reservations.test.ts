import { describe, expect, it, vi } from "vitest";
import { checkAssignment, REFUSAL_SECTION, refusalSections } from "../src/reservations.js";

function makePort(settings: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    settings: vi.fn(async () => settings),
    agents: vi.fn(async () => [{ id: "kael", name: "Kael", title: null, capabilities: null, status: "idle", model: null, effort: null }]),
    projects: vi.fn(async () => [
      { id: "nefald", name: "Nefald", description: null },
      { id: "microvac", name: "Microvac", description: null },
    ]),
    routedAwaitingAnswer: vi.fn(async () => true),
    ...overrides,
  };
}

const context = { companyId: "c1", actorAgentId: "chief", assigneeAgentId: "kael", projectId: "microvac" };

describe("checkAssignment", () => {
  it("rejects an agent reserved elsewhere, naming its projects", async () => {
    const verdict = await checkAssignment({ status: "allowed" }, context, makePort({ reservations: { kael: ["nefald"] } }));
    expect(verdict).toEqual({
      status: "rejected",
      message: "Kael is reserved to project Nefald; this task is in project Microvac. Assign someone else, or move the task to one of these projects.",
      reservedProjects: [{ id: "nefald", name: "Nefald" }],
    });
  });

  it("allows the reserved projects, tasks without project, unreserved agents and the switch off", async () => {
    const port = makePort({ reservations: { kael: ["nefald"] } });
    expect(await checkAssignment({ status: "allowed" }, { ...context, projectId: "nefald" }, port)).toEqual({ status: "allowed" });
    expect(await checkAssignment({ status: "allowed" }, { ...context, projectId: null }, port)).toEqual({ status: "allowed" });
    expect(await checkAssignment({ status: "allowed" }, { ...context, assigneeAgentId: "noa" }, port)).toEqual({ status: "allowed" });
    expect(
      await checkAssignment({ status: "allowed" }, context, makePort({ reservedProjects: false, reservations: { kael: ["nefald"] } })),
    ).toEqual({ status: "allowed" });
  });

  it("answers with ids when the database is not attached", async () => {
    const port = makePort({ reservations: { kael: ["nefald"] } }, { projects: vi.fn(async () => { throw new Error("detached"); }) });
    const verdict = await checkAssignment({ status: "allowed" }, context, port);
    expect(verdict).toMatchObject({ status: "rejected", reservedProjects: [{ id: "nefald", name: "nefald" }] });
  });
});

describe("refusalSections", () => {
  const wake = { companyId: "c1", issueId: "t1", agentId: "kael" };

  it("adds the refusal instruction for the routed agent that has not answered", async () => {
    const sections = await refusalSections(["other"], wake, makePort({ enabled: true }));
    expect(sections).toEqual(["other", REFUSAL_SECTION.replace("{issueId}", "t1")]);
    expect(sections[1]).toContain("PATCH /api/issues/t1");
    expect(sections[1]).toMatch(/no worktree/);
  });

  it("adds nothing with routing off, the switch off, or once the agent answered", async () => {
    expect(await refusalSections([], wake, makePort({ enabled: false }))).toEqual([]);
    expect(await refusalSections([], wake, makePort({ enabled: true, reservedProjects: false }))).toEqual([]);
    expect(await refusalSections([], wake, makePort({ enabled: true }, { routedAwaitingAnswer: vi.fn(async () => false) }))).toEqual([]);
  });
});
