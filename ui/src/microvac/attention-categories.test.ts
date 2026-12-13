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
import { attentionResponseEffort } from "./attention-response-effort";

const card = (id: string, sourceKind: AttentionItem["sourceKind"]) =>
  ({ id, sourceKind, severity: "medium", activityAt: "2026-12-01T10:00:00Z", project: null, workspace: null }) as unknown as AttentionItem;

describe("response effort", () => {
  const interaction = (kind: string, detail: Record<string, unknown> | null = null, metadata: Record<string, unknown> = {}) => ({
    sourceKind: "issue_thread_interaction", subject: { metadata: { kind, ...metadata } }, detail: detail && { kind: kind === "ask_user_questions" ? "questions" : "item_verdicts", ...detail },
  }) as unknown as AttentionItem;
  it("estimates from card type and validated counts without mistaking missing data for quick", () => {
    const cases: [AttentionItem, string][] = [
      [interaction("request_confirmation"), "quick"],
      [interaction("request_confirmation", null, { requestKind: "tool_action" }), "quick"],
      [interaction("request_confirmation", null, { requestKind: "access" }), "quick"],
      [interaction("request_confirmation", null, { requestKind: "secret" }), "medium"],
      [interaction("request_confirmation", null, { requestKind: "connection" }), "medium"],
      [interaction("request_confirmation", null, { requestKind: "deliverable" }), "deep"],
      [interaction("request_confirmation", null, { isPlanTarget: true }), "deep"],
      [interaction("suggest_tasks"), "medium"],
      ...[1, 2, 4, 5].map((n): [AttentionItem, string] => [interaction("ask_user_questions", { questionCount: n }), n === 1 ? "quick" : n < 5 ? "medium" : "deep"]),
      ...[1, 3, 4].map((n): [AttentionItem, string] => [interaction("request_item_verdicts", { itemCount: n }), n < 4 ? "medium" : "deep"]),
      ...[undefined, 0, -1, 1.5, "2"].map((n): [AttentionItem, string] => [interaction("ask_user_questions", { questionCount: n }), "unknown"]),
      [interaction("request_item_verdicts"), "unknown"],
      ...(["decision", "approval", "join_request", "budget_alert", "review", "blocker_attention", "failed_run", "agent_error_alert", "recovery_action", "productivity_review"] as const).map((sourceKind): [AttentionItem, string] => [
        { sourceKind, subject: { metadata: {} }, detail: null } as unknown as AttentionItem,
        ({ decision: "medium", approval: "medium", join_request: "quick", budget_alert: "medium", review: "deep", blocker_attention: "deep", failed_run: "deep", agent_error_alert: "deep", recovery_action: "deep", productivity_review: "unknown" } as const)[sourceKind],
      ]),
    ];
    for (const [value, expected] of cases) expect(attentionResponseEffort(value)).toBe(expected);
  });
});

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
