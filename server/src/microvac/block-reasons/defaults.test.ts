import { describe, expect, it } from "vitest";
import { inheritedDetail } from "./defaults.js";

const child = { id: "c1", status: "in_progress", parentId: "p1", identifier: "MV-2", title: "Child" };

describe("inherited block reason detail", () => {
  it("names the descendant and its reason, keeping a pending question's interaction", () => {
    expect(
      inheritedDetail(child, { id: "awaiting_human_answer", label: "Awaiting your answer", priority: 10, detail: { text: "Which database?", interactionId: "i-1" } }),
    ).toEqual({ issueId: "c1", identifier: "MV-2", title: "Child", reasonId: "awaiting_human_answer", interactionId: "i-1" });
    expect(inheritedDetail(child, { id: "agent_failed", label: "Agent failed", priority: 20, detail: { text: "boom" } })).toEqual({
      issueId: "c1", identifier: "MV-2", title: "Child", reasonId: "agent_failed",
    });
  });

  it("passes a deeper descendant's detail through", () => {
    const deeper = { issueId: "g1", identifier: "MV-3", title: "Grandchild", reasonId: "awaiting_human_answer", interactionId: "i-2" };
    expect(inheritedDetail(child, { id: "blocked_by_child", label: "Blocked by a subtask", priority: 30, detail: deeper })).toBe(deeper);
  });
});
