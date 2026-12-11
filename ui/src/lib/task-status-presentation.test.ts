import { describe, expect, it } from "vitest";
import { resolveTaskStatusPresentation, scheduledTaskCheckAt, taskStatusIconProps } from "./task-status-presentation";

describe("execution-backed task status", () => {
  it("distinguishes scheduled monitoring, active runs and idle tasks in list projections", () => {
    const scheduled = { status: "in_progress", executionRunId: null, monitorNextCheckAt: new Date("2026-12-12T15:15:00Z") };
    expect(resolveTaskStatusPresentation(taskStatusIconProps(scheduled)).glyphStatus).toBe("monitoring");
    expect(resolveTaskStatusPresentation(taskStatusIconProps({ ...scheduled, executionRunId: "run" })).glyphStatus).toBe("in_progress");
    expect(resolveTaskStatusPresentation(taskStatusIconProps({ ...scheduled, monitorNextCheckAt: null })).glyphStatus).toBe("todo");
  });
  it("rejects stale, invalid and non-active monitor dates", () => {
    const task = { status: "in_progress", executionRunId: null, monitorNextCheckAt: "2026-12-12T15:15:00Z" };
    for (const candidate of [
      { ...task, executionState: { monitor: { status: "cleared" } } },
      { ...task, executionState: { monitor: { status: "triggered" } } },
      { ...task, monitorNextCheckAt: "invalid" },
      { ...task, status: "done" },
    ]) expect(scheduledTaskCheckAt(candidate)).toBeNull();
  });

  it.each([
    ["todo", "Todo"],
    ["in_review", "In Review"],
    ["blocked", "Blocked"],
    ["monitoring", "Monitoring"],
    ["in_progress", "In Progress"],
  ])("uses server presentation %s for a task whose lifecycle is in_progress", (displayStatus, label) => {
    expect(resolveTaskStatusPresentation({ status: "in_progress", displayStatus })).toEqual({
      glyphStatus: displayStatus, label, ariaLabel: label,
    });
  });

  it("keeps external conversation waits idle after projection", () => {
    expect(resolveTaskStatusPresentation({ status: "in_progress", displayStatus: "in_review", externalConversationState: "waiting" }))
      .toEqual({ glyphStatus: "idle", label: "Idle", ariaLabel: "Idle" });
  });

  it.each(["done", "cancelled", "blocked", "in_review", "todo"])("preserves an optimistic %s transition over a stale display status", (status) => {
    expect(resolveTaskStatusPresentation({ status, displayStatus: "in_progress" }).glyphStatus).toBe(status);
  });

  it("preserves status when the server did not send a projection", () => {
    expect(resolveTaskStatusPresentation({ status: "in_progress" }).label).toBe("In Progress");
    expect(resolveTaskStatusPresentation({ status: "done" }).label).toBe("Done");
  });
});
