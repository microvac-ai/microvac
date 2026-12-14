// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildCauseCards,
  causeBadgeLabel,
  countStuckCauses,
  DEFAULT_SORT_MODE,
  groupCauseCardsByBadge,
  isActionRequired,
  isNormalWaitingReason,
  readSortMode,
  reportSubtask,
  sortCauseCardsChronologically,
  sortModeStorageKey,
  writeSortMode,
} from "../src/model.js";
import type { BlockedTask, BlockReason } from "../src/types.js";

function task(id: string, extra: Partial<BlockedTask> = {}): BlockedTask {
  return {
    id,
    identifier: `MON-${id}`,
    title: `Task ${id}`,
    status: "in_progress",
    assigneeAgentId: null,
    assigneeUserId: null,
    updatedAt: "2026-12-02T10:00:00.000Z",
    ...extra,
  };
}

const failed: BlockReason = { id: "agent_failed", label: "Agent failed", priority: 20 };
const plugin: BlockReason = { id: "waiting_on_ci", label: "Waiting on CI", priority: 50, detail: { text: "CI is red on rc" } };

function childOf(nextId: string, reasonId?: string): BlockReason {
  return { id: "blocked_by_child", label: "Blocked by a subtask", priority: 30, detail: { issueId: nextId, reasonId } };
}

describe("buildCauseCards", () => {
  it.each([
    ["active_child", "agent_running", true],
    ["active_dependency", "agent_running", true],
    ["scheduled_monitor", "agent_running", true],
    ["pending_decision", "awaiting_human", false],
    ["ready_to_resume", "agent_running", false],
    ["stalled_review", "agent_failed", false],
    ["attention_required", "agent_failed", false],
    ["agent_failed", "agent_failed", false],
  ] as const)("uses the server final reason %s", (reason, badge, normalWait) => {
    const card = buildCauseCards([[
      task("root", {
        status: "blocked",
        blockerAttention: { state: normalWait ? "covered" : "needs_attention", reason, terminalBlocker: { id: "root", status: "blocked" } },
      }),
    ]])[0]!;
    expect(card.reason).toBe(reason);
    expect(card.badge).toBe(badge);
    expect(isNormalWaitingReason(card.reason)).toBe(normalWait);
    expect(isActionRequired(card)).toBe(!normalWait);
  });

  it("keeps review actionable when the server also reports a scheduled monitor", () => {
    const card = buildCauseCards([[
      task("root", {
        status: "blocked",
        blockerAttention: { state: "covered", reason: "scheduled_monitor", terminalBlocker: { id: "review", status: "in_review" } },
      }),
    ]])[0]!;
    expect(card.reason).toBe("stalled_review");
    expect(isActionRequired(card)).toBe(true);
  });

  it("collapses a chain of N blocked tickets leading to the same cause into one card (MON-1195 real case)", () => {
    const terminal = { id: "1192", identifier: "MON-1192", title: "Relaunch Tsuzuri staging ArgoCD sync" };
    const chainAttention = { state: "needs_attention" as const, terminalBlocker: terminal };
    const cards = buildCauseCards([
      [
        task("1170", { identifier: "MON-1170", title: "Four", blockReason: childOf("1192", "awaiting_human_answer"), blockerAttention: chainAttention }),
        task("970", { identifier: "MON-970", title: "One", blockReason: childOf("1164", "awaiting_human_answer"), blockerAttention: chainAttention }),
        task("1164", { identifier: "MON-1164", title: "Two", blockReason: childOf("1169", "awaiting_human_answer"), blockerAttention: chainAttention }),
        task("1169", { identifier: "MON-1169", title: "Three", blockReason: childOf("1170", "awaiting_human_answer"), blockerAttention: chainAttention }),
      ],
    ]);
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.id).toBe("1192");
    expect(card.identifier).toBe("MON-1192");
    expect(card.title).toBe("Relaunch Tsuzuri staging ArgoCD sync");
    expect(card.badge).toBe("awaiting_human");
    expect(card.chain.map((link) => link.identifier)).toEqual(["MON-970", "MON-1164", "MON-1169", "MON-1170", "MON-1192"]);
    expect(card.tasks.map((t) => t.id)).toEqual(["970", "1164", "1169", "1170"]);
  });

  it("keeps a blocked task outside any chain as its own card", () => {
    const cards = buildCauseCards([[task("1", { blockReason: failed })]]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.chain).toHaveLength(1);
    expect(cards[0]!.id).toBe("1");
    expect(cards[0]!.badge).toBe("agent_failed");
  });

  it("badges agent_failed for a task's own agent_failed, or a chain's inherited leaf agent_failed", () => {
    expect(buildCauseCards([[task("1", { blockReason: failed })]])[0]!.badge).toBe("agent_failed");
    expect(buildCauseCards([[task("1", { blockReason: childOf("2", "agent_failed") })]])[0]!.badge).toBe("agent_failed");
  });

  it("badges awaiting_human for a chain's inherited leaf awaiting_human_answer", () => {
    expect(buildCauseCards([[task("1", { blockReason: childOf("2", "awaiting_human_answer") })]])[0]!.badge).toBe("awaiting_human");
  });

  it("badges awaiting_human for a sealed vault, its own or a chain's inherited leaf (ADR 0023)", () => {
    expect(buildCauseCards([[task("1", { blockReason: { id: "vault_sealed", label: "Vault sealed", priority: 5 } })]])[0]!.badge).toBe("awaiting_human");
    expect(buildCauseCards([[task("1", { blockReason: childOf("2", "vault_sealed") })]])[0]!.badge).toBe("awaiting_human");
  });

  it("badges project_paused for a task waiting on a paused project, never counted as stuck (ADR 0030)", () => {
    const paused: BlockReason = { id: "blocked_by_paused_project", label: "Blocked by a paused project", priority: 40,
      detail: { issueId: "9", projectName: "Mobile", resumeAt: "2027-06-10T00:00:00.000Z" } };
    const cards = buildCauseCards([[task("1", { blockReason: paused }), task("2", { blockReason: childOf("3", "blocked_by_paused_project") })]]);
    expect(cards.map((card) => card.badge)).toEqual(["project_paused", "project_paused"]);
    expect(countStuckCauses(cards)).toBe(0);
    expect(groupCauseCardsByBadge([...buildCauseCards([[task("4", { blockReason: failed })]]), ...cards]).map((g) => g.badge))
      .toEqual(["agent_failed", "project_paused"]);
  });

  it("badges agent_running when the blocker chain is covered (active work, no action needed)", () => {
    const cards = buildCauseCards([[task("1", { blockReason: plugin, blockerAttention: { state: "covered" } })]]);
    expect(cards[0]!.badge).toBe("agent_running");
  });

  it("badges agent_failed as the default (stalled/needs_attention, or no blockerAttention at all)", () => {
    expect(buildCauseCards([[task("1", { blockReason: plugin, blockerAttention: { state: "stalled" } })]])[0]!.badge).toBe("agent_failed");
    expect(buildCauseCards([[task("1", { status: "blocked" })]])[0]!.badge).toBe("agent_failed");
  });

  it("leaves tasks waiting on a human answer themselves to the Decisions page", () => {
    const answer: BlockReason = { id: "awaiting_human_answer", label: "Awaiting your answer", priority: 10 };
    const cards = buildCauseCards([[task("1", { status: "blocked", blockReason: answer }), task("2", { blockReason: failed })]]);
    expect(cards.flatMap((card) => card.tasks.map((t) => t.id))).toEqual(["2"]);
  });

  it("excludes tasks deliberately moved to backlog, even if a stale reason still clings to them", () => {
    const cards = buildCauseCards([[task("1", { status: "backlog", blockReason: failed }), task("2", { status: "backlog" }), task("3", { blockReason: failed })]]);
    expect(cards.flatMap((card) => card.tasks.map((t) => t.id))).toEqual(["3"]);
  });

  it("lists a task once when it appears in both lists", () => {
    const blocked = task("1", { status: "blocked", blockReason: failed });
    const cards = buildCauseCards([[blocked], [task("1", { status: "blocked" })]]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.tasks).toHaveLength(1);
  });

  it("never drops a task even if the chain has a gap or a cycle", () => {
    // '1' points to '2', '2' points back to '1': a cycle with no clean root.
    const cards = buildCauseCards([[task("1", { blockReason: childOf("2", "agent_failed") }), task("2", { blockReason: childOf("1", "agent_failed") })]]);
    const ids = cards.flatMap((card) => card.tasks.map((t) => t.id));
    expect(new Set(ids)).toEqual(new Set(["1", "2"]));
  });
});

describe("groupCauseCardsByBadge", () => {
  it("orders groups agent_failed, then awaiting_human, then agent_running, sorted by recency within a group", () => {
    const cards = buildCauseCards([
      [
        task("running", { blockReason: plugin, blockerAttention: { state: "covered" }, updatedAt: "2026-12-01T00:00:00.000Z" }),
        task("human", { blockReason: childOf("x", "awaiting_human_answer"), updatedAt: "2026-12-02T00:00:00.000Z" }),
        task("failed-old", { blockReason: failed, updatedAt: "2026-12-01T00:00:00.000Z" }),
        task("failed-new", { blockReason: failed, updatedAt: "2026-12-03T00:00:00.000Z" }),
      ],
    ]);
    const groups = groupCauseCardsByBadge(cards);
    expect(groups.map((group) => group.badge)).toEqual(["agent_failed", "awaiting_human", "agent_running"]);
    expect(groups[0]!.label).toBe(causeBadgeLabel("agent_failed"));
    expect(groups[0]!.label).toBe("Agent failed");
    expect(groups[0]!.cards.map((card) => card.id)).toEqual(["failed-new", "failed-old"]);
  });

  it("omits a badge with no causes", () => {
    const cards = buildCauseCards([[task("1", { blockReason: failed })]]);
    expect(groupCauseCardsByBadge(cards).map((group) => group.badge)).toEqual(["agent_failed"]);
  });
});

describe("sortCauseCardsChronologically", () => {
  it("is one flat list, most recently updated first", () => {
    const cards = buildCauseCards([
      [
        task("old", { blockReason: failed, updatedAt: "2026-12-01T09:00:00.000Z" }),
        task("new", { status: "blocked", updatedAt: "2026-12-03T09:00:00.000Z" }),
        task("mid", { blockReason: failed, updatedAt: "2026-12-02T09:00:00.000Z" }),
      ],
    ]);
    expect(sortCauseCardsChronologically(cards).map((card) => card.id)).toEqual(["new", "mid", "old"]);
  });
});

describe("countStuckCauses", () => {
  it("counts only agent_failed causes", () => {
    const cards = buildCauseCards([
      [
        task("1", { blockReason: failed }),
        task("2", { blockReason: plugin, blockerAttention: { state: "covered" } }),
        task("3", { blockReason: childOf("x", "awaiting_human_answer") }),
      ],
    ]);
    expect(countStuckCauses(cards)).toBe(1);
  });

  it("counts a cause the sidebar badges agent_failed, even when its underlying reason is attention_required or stalled_review (MON-1748)", () => {
    const cards = buildCauseCards([
      [
        task("1", { blockReason: plugin, blockerAttention: { state: "needs_attention", reason: "attention_required" } }),
        task("2", { blockReason: plugin, blockerAttention: { state: "stalled", reason: "stalled_review" } }),
      ],
    ]);
    expect(cards.map((card) => card.badge)).toEqual(["agent_failed", "agent_failed"]);
    expect(countStuckCauses(cards)).toBe(2);
  });
});

describe("reportSubtask", () => {
  it("is a to-do subtask of the blocked task, for the configured agent", () => {
    const sub = reportSubtask(task("5", { title: "Ship it" }), "agent-9", "Agent failed");
    expect(sub).toMatchObject({ parentId: "5", status: "todo", assigneeAgentId: "agent-9", title: "Unblock MON-5: Ship it" });
    expect(sub.description).toContain("MON-5 is blocked: Agent failed");
  });
});

describe("sort mode persistence", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("defaults to by_type with nothing saved", () => {
    expect(readSortMode("c1")).toBe("by_type");
    expect(DEFAULT_SORT_MODE).toBe("by_type");
  });

  it("round-trips a saved choice, namespaced per company", () => {
    writeSortMode("c1", "chronological");
    expect(readSortMode("c1")).toBe("chronological");
    expect(readSortMode("c2")).toBe("by_type");
    expect(localStorage.getItem(sortModeStorageKey("c1"))).toBe("chronological");
  });

  it("ignores a corrupt or unknown stored value", () => {
    localStorage.setItem(sortModeStorageKey("c1"), "garbage");
    expect(readSortMode("c1")).toBe("by_type");
  });
});
