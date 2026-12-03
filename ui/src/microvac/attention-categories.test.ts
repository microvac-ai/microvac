import { describe, expect, it } from "vitest";
import type { AttentionItem } from "@paperclipai/shared";
import {
  attentionItemMatchesFilters,
  buildAttentionFilterOptions,
  countActiveAttentionFilters,
  defaultAttentionFilterState,
  groupAttentionItems,
} from "@/lib/attention";
import { attentionCategory } from "./attention-categories";

const card = (id: string, sourceKind: AttentionItem["sourceKind"]) =>
  ({ id, sourceKind, severity: "medium", activityAt: "2026-12-01T10:00:00Z", project: null, workspace: null }) as unknown as AttentionItem;

describe("Needs You categories", () => {
  const items = [card("r", "review"), card("q", "issue_thread_interaction"), card("f", "failed_run"), card("b", "blocker_attention"), card("$", "budget_alert"), card("a", "approval")];

  it("maps each attention source to the answer it waits for", () => {
    expect(items.map(attentionCategory)).toEqual(["review", "question", "agent_failed", "subtask", "other", "review"]);
    expect(attentionCategory(card("x", "recovery_action"))).toBe("agent_failed");
  });

  it("groups the feed by category in a fixed order", () => {
    expect(groupAttentionItems(items, "category").map((group) => [group.label, group.items.map((item) => item.id)])).toEqual([
      ["Questions", ["q"]],
      ["Subtasks", ["b"]],
      ["Agent failures", ["f"]],
      ["Reviews and approvals", ["r", "a"]],
      ["Other", ["$"]],
    ]);
  });

  it("filters the feed by category and offers only the categories present", () => {
    const filters = { ...defaultAttentionFilterState, categories: ["question" as const, "subtask" as const] };
    expect(items.filter((item) => attentionItemMatchesFilters(item, filters)).map((item) => item.id)).toEqual(["q", "b"]);
    expect(countActiveAttentionFilters(filters)).toBe(2);
    expect(buildAttentionFilterOptions([items[0], items[1]]).categories).toEqual(["question", "review"]);
  });
});
