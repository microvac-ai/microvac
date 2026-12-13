import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queueCreatedIssueWakeup } from "./assignment-wake-hold.js";
import { HookRegistry } from "./kernel/hooks.js";

describe("created task wake hold (MON-1664)", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  const issue = { id: "t1", companyId: "c1", assigneeAgentId: "kael", status: "todo" };
  function wake(target = issue) {
    const order: string[] = [];
    const heartbeat = { wakeup: vi.fn(async (_agentId: string, _options?: unknown) => order.push("wake")) };
    return { heartbeat, order, input: { heartbeat, issue: target, reason: "issue_assigned", mutation: "create", contextSource: "issue.create" } };
  }

  it("wakes at once without a plugin", async () => {
    const { heartbeat, input } = wake();
    queueCreatedIssueWakeup(input);
    expect(heartbeat.wakeup).toHaveBeenCalledTimes(1);
    expect(heartbeat.wakeup.mock.calls[0]![0]).toBe("kael");
  });

  it("wakes the assignee once the plugins are done", async () => {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    const { heartbeat, order, input } = wake();
    const seen: unknown[] = [];
    root.hooks.register("issue.assignmentWake.before", async (value, context) => {
      seen.push(context);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push("routed");
      return value;
    });
    await queueCreatedIssueWakeup(input);
    expect(seen).toEqual([{ companyId: "c1", issueId: "t1", assigneeAgentId: "kael", mutation: "create" }]);
    expect(order).toEqual(["routed", "wake"]);
    expect(heartbeat.wakeup).toHaveBeenCalledTimes(1);
  });

  it("still wakes when a plugin fails or runs late", async () => {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("issue.assignmentWake.before", () => {
      throw new Error("boom");
    });
    const failed = wake();
    await queueCreatedIssueWakeup(failed.input);
    expect(failed.heartbeat.wakeup).toHaveBeenCalledTimes(1);

    const late = new Context();
    fibers.push(await late.plugin(HookRegistry));
    late.hooks.register("issue.assignmentWake.before", () => new Promise(() => {}));
    const slow = wake();
    await queueCreatedIssueWakeup(slow.input, { holdMs: 10 });
    expect(slow.heartbeat.wakeup).toHaveBeenCalledTimes(1);
  });

  it("neither holds nor wakes a backlog or unassigned task", async () => {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    const handler = vi.fn((value: null) => value);
    root.hooks.register("issue.assignmentWake.before", handler);
    const backlog = wake({ ...issue, status: "backlog" });
    await queueCreatedIssueWakeup(backlog.input);
    const unassigned = wake({ ...issue, assigneeAgentId: null as unknown as string });
    await queueCreatedIssueWakeup(unassigned.input);
    expect(handler).not.toHaveBeenCalled();
    expect(backlog.heartbeat.wakeup).not.toHaveBeenCalled();
    expect(unassigned.heartbeat.wakeup).not.toHaveBeenCalled();
  });
});
