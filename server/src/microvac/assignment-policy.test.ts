import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { assertAgentAssignmentAllowed } from "./assignment-policy.js";
import { HookRegistry } from "./kernel/hooks.js";

describe("assertAgentAssignmentAllowed", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function bootWithReservation() {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("issue.assignment.check", (value, context) =>
      context.assigneeAgentId === "kael" && context.projectId !== "nefald"
        ? { status: "rejected" as const, message: "Kael is reserved to Nefald", reservedProjects: [{ id: "nefald", name: "Nefald" }] }
        : value,
    );
  }

  const agent = { actor: { type: "agent", agentId: "chief" } };

  it("refuses an agent assigning outside the reserved projects with 422 naming them", async () => {
    await bootWithReservation();
    await expect(assertAgentAssignmentAllowed(agent, "c1", { assigneeAgentId: "kael", projectId: "microvac" })).rejects.toMatchObject({
      status: 422,
      details: { code: "agent_reserved_to_projects", reservedProjects: [{ id: "nefald", name: "Nefald" }] },
    });
    await expect(assertAgentAssignmentAllowed(agent, "c1", { assigneeAgentId: "kael", projectId: "nefald" })).resolves.toBeUndefined();
    await expect(assertAgentAssignmentAllowed(agent, "c1", { assigneeUserId: "u1" } as never)).resolves.toBeUndefined();
  });

  it("never limits board users", async () => {
    await bootWithReservation();
    await expect(
      assertAgentAssignmentAllowed({ actor: { type: "board" } }, "c1", { assigneeAgentId: "kael", projectId: "microvac" }),
    ).resolves.toBeUndefined();
  });

  it("allows everything when no plugin answers", async () => {
    await expect(assertAgentAssignmentAllowed(agent, "c1", { assigneeAgentId: "kael", projectId: "microvac" })).resolves.toBeUndefined();
  });
});
