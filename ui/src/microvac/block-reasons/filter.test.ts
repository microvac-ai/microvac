import { describe, expect, it } from "vitest";
import type { Issue } from "@paperclipai/shared";
import { applyIssueFilters, countActiveIssueFilters, defaultIssueFilterState, normalizeIssueFilterState } from "@/lib/issue-filters";
import { filterByBlockReasons, normalizeBlockReasonFilter } from "./filter";

const task = (id: string, reasonId: string | null) =>
  ({ id, status: "in_progress", priority: "medium", blockReason: reasonId ? { id: reasonId, label: reasonId, priority: 1 } : null }) as unknown as Issue;

describe("block reason filter", () => {
  const tasks = [task("q", "awaiting_human_answer"), task("f", "agent_failed"), task("c", "blocked_by_child"), task("n", null)];

  it("keeps the tasks with one of the selected reasons", () => {
    expect(filterByBlockReasons(tasks, ["awaiting_human_answer", "blocked_by_child"]).map((t) => t.id)).toEqual(["q", "c"]);
    expect(filterByBlockReasons(tasks, [])).toBe(tasks);
    expect(filterByBlockReasons(tasks, undefined)).toBe(tasks);
  });

  it("is part of the task filter state, counted once and restored from storage", () => {
    const state = normalizeIssueFilterState({ ...defaultIssueFilterState, blockReasons: ["agent_failed", 3] });
    expect(state.blockReasons).toEqual(["agent_failed"]);
    expect(applyIssueFilters(tasks, state).map((t) => t.id)).toEqual(["f"]);
    expect(countActiveIssueFilters(state)).toBe(1);
    expect(normalizeIssueFilterState({ ...defaultIssueFilterState })).toEqual(defaultIssueFilterState);
    expect(normalizeBlockReasonFilter("x")).toEqual({});
  });
});
