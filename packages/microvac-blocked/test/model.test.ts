// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  blockedDetail,
  blockStatus,
  countStuckTasks,
  DEFAULT_SORT_MODE,
  groupBlockedTasks,
  readSortMode,
  reportSubtask,
  sortBlockedTasksChronologically,
  sortModeStorageKey,
  STATUS_BLOCKED_GROUP,
  waitingOnText,
  writeSortMode,
} from "../src/model.js";
import type { BlockedTask, BlockReason } from "../src/types.js";

const label = (id: string, fallback?: string) => ({ agent_failed: "Agent failed", blocked_by_child: "Blocked by a subtask" })[id] ?? fallback ?? id;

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
const child: BlockReason = { id: "blocked_by_child", label: "Blocked by a subtask", priority: 30, detail: { identifier: "MON-965" } };
const plugin: BlockReason = { id: "waiting_on_ci", label: "Waiting on CI", priority: 50, detail: { text: "CI is red on rc" } };

describe("groupBlockedTasks", () => {
  it("groups by block reason in priority order, with tasks set to blocked without one last", () => {
    const groups = groupBlockedTasks(
      [
        [task("1", { blockReason: child }), task("2", { blockReason: failed }), task("3", { blockReason: plugin })],
        [task("4", { status: "blocked" })],
      ],
      label,
    );
    expect(groups.map((group) => [group.id, group.label, group.tasks.map((t) => t.id)])).toEqual([
      ["agent_failed", "Agent failed", ["2"]],
      ["blocked_by_child", "Blocked by a subtask", ["1"]],
      ["waiting_on_ci", "Waiting on CI", ["3"]],
      [STATUS_BLOCKED_GROUP, "Status: blocked", ["4"]],
    ]);
  });

  it("leaves tasks waiting on a human answer to the Decisions page", () => {
    const answer: BlockReason = { id: "awaiting_human_answer", label: "Awaiting your answer", priority: 10 };
    const groups = groupBlockedTasks([[task("1", { status: "blocked", blockReason: answer }), task("2", { blockReason: failed })]], label);
    expect(groups.flatMap((group) => group.tasks.map((t) => t.id))).toEqual(["2"]);
  });

  it("lists a task in both lists once, under its reason", () => {
    const blocked = task("1", { status: "blocked", blockReason: child });
    const groups = groupBlockedTasks([[blocked], [task("1", { status: "blocked" })]], label);
    expect(groups.map((group) => [group.id, group.tasks.length])).toEqual([["blocked_by_child", 1]]);
  });

  it("puts the task blocked the longest first, and skips tasks that are neither", () => {
    const groups = groupBlockedTasks(
      [
        [
          task("new", { blockReason: failed, updatedAt: "2026-12-02T11:00:00.000Z" }),
          task("old", { blockReason: failed, updatedAt: "2026-12-01T11:00:00.000Z" }),
        ],
        [task("done", { status: "done" })],
        undefined,
      ],
      label,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.tasks.map((t) => t.id)).toEqual(["old", "new"]);
  });

  it("excludes tasks deliberately moved to backlog, even if a stale reason still clings to them", () => {
    const groups = groupBlockedTasks(
      [[task("1", { status: "backlog", blockReason: failed }), task("2", { status: "backlog" }), task("3", { blockReason: failed })]],
      label,
    );
    expect(groups.flatMap((group) => group.tasks.map((t) => t.id))).toEqual(["3"]);
  });

  it("sorts stuck tasks before waiting tasks within a group", () => {
    const covered = { state: "covered" as const };
    const groups = groupBlockedTasks(
      [
        [
          task("waiting", { blockReason: child, updatedAt: "2026-12-01T09:00:00.000Z", blockerAttention: covered }),
          task("stuck", { blockReason: child, updatedAt: "2026-12-02T09:00:00.000Z", blockerAttention: { state: "stalled" } }),
        ],
      ],
      label,
    );
    expect(groups[0]!.tasks.map((t) => t.id)).toEqual(["stuck", "waiting"]);
  });
});

describe("blockStatus", () => {
  it("is stuck for a task's own agent_failed", () => {
    expect(blockStatus(task("1", { blockReason: failed }))).toBe("stuck");
  });

  it("is stuck for blocked_by_child whose leaf failed, waiting when the leaf awaits a human answer", () => {
    expect(blockStatus(task("1", { blockReason: { ...child, detail: { ...child.detail, reasonId: "agent_failed" } } }))).toBe("stuck");
    expect(blockStatus(task("1", { blockReason: { ...child, detail: { ...child.detail, reasonId: "awaiting_human_answer" } } }))).toBe(
      "waiting",
    );
  });

  it("follows blockerAttention.state when no own or child failure applies", () => {
    expect(blockStatus(task("1", { blockReason: child, blockerAttention: { state: "covered" } }))).toBe("waiting");
    expect(blockStatus(task("1", { blockReason: child, blockerAttention: { state: "stalled" } }))).toBe("stuck");
    expect(blockStatus(task("1", { blockReason: child, blockerAttention: { state: "needs_attention" } }))).toBe("stuck");
  });

  it("is stuck when blocked with no open blocker at all (no blockerAttention)", () => {
    expect(blockStatus(task("1", { status: "blocked" }))).toBe("stuck");
  });
});

describe("waitingOnText", () => {
  it("names what is blocking, else the terminal blocker from blockerAttention", () => {
    expect(waitingOnText(task("1", { blockReason: child }))).toBe("waiting on MON-965");
    expect(waitingOnText(task("1", { blockerAttention: { state: "covered", terminalBlocker: { id: "x", identifier: "MON-1148" } } }))).toBe(
      "waiting on MON-1148",
    );
    expect(waitingOnText(task("1", { status: "blocked" }))).toBeNull();
  });
});

describe("countStuckTasks", () => {
  it("counts only stuck tasks across groups", () => {
    const groups = groupBlockedTasks(
      [
        [
          task("1", { blockReason: failed }),
          task("2", { blockReason: child, blockerAttention: { state: "covered" } }),
          task("3", { blockReason: child, blockerAttention: { state: "stalled" } }),
        ],
      ],
      label,
    );
    expect(countStuckTasks(groups)).toBe(2);
  });
});

describe("blockedDetail", () => {
  it("names the blocking task, else the reason text, else the blockers", () => {
    expect(blockedDetail(task("1", { blockReason: child }))).toBe("blocked by MON-965");
    expect(blockedDetail(task("1", { blockReason: plugin }))).toBe("CI is red on rc");
    expect(blockedDetail(task("1", { status: "blocked", blockedBy: [{ id: "x", identifier: "MON-7", title: "Seven" }, { id: "y", identifier: null, title: "Why" }] }))).toBe(
      "blocked by MON-7, Why",
    );
    expect(blockedDetail(task("1", { status: "blocked" }))).toBeNull();
  });
});

describe("reportSubtask", () => {
  it("is a to-do subtask of the blocked task, for the configured agent", () => {
    const sub = reportSubtask(task("5", { title: "Ship it" }), "agent-9", "Agent failed");
    expect(sub).toMatchObject({ parentId: "5", status: "todo", assigneeAgentId: "agent-9", title: "Unblock MON-5: Ship it" });
    expect(sub.description).toContain("MON-5 is blocked: Agent failed");
  });
});

describe("sortBlockedTasksChronologically", () => {
  it("is one flat list, most recently updated first, with no groups", () => {
    const tasks = sortBlockedTasksChronologically([
      [
        task("old", { blockReason: failed, updatedAt: "2026-12-01T09:00:00.000Z" }),
        task("new", { status: "blocked", updatedAt: "2026-12-03T09:00:00.000Z" }),
      ],
      [task("mid", { blockReason: child, updatedAt: "2026-12-02T09:00:00.000Z" })],
    ]);
    expect(tasks.map((t) => t.id)).toEqual(["new", "mid", "old"]);
  });

  it("applies the same filtering as groupBlockedTasks: no decisions, no backlog, no duplicates", () => {
    const answer: BlockReason = { id: "awaiting_human_answer", label: "Awaiting your answer", priority: 10 };
    const tasks = sortBlockedTasksChronologically([
      [
        task("1", { status: "blocked", blockReason: answer }),
        task("2", { status: "backlog", blockReason: failed }),
        task("3", { blockReason: failed, updatedAt: "2026-12-01T09:00:00.000Z" }),
      ],
      [task("3", { status: "blocked" })],
    ]);
    expect(tasks.map((t) => t.id)).toEqual(["3"]);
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
