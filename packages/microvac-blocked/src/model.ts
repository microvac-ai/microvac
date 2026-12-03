import type { BlockedTask } from "./types.js";

/** Group of tasks set to `blocked` with no computed block reason. */
export const STATUS_BLOCKED_GROUP = "status_blocked";

/** Tasks waiting on a human answer are on the Decisions page, not here. */
export const DECISION_REASON = "awaiting_human_answer";

export interface BlockedGroup {
  /** Block reason id, or `STATUS_BLOCKED_GROUP`. */
  id: string;
  label: string;
  tasks: BlockedTask[];
}

/** Order of the groups: the reason's priority (lower first), "Status: blocked" last. */
function groupRank(task: BlockedTask): number {
  return task.blockReason ? task.blockReason.priority : Number.POSITIVE_INFINITY;
}

/** A task set to `backlog` was deliberately shelved: never on the Blocked page. */
const EXCLUDED_STATUS = "backlog";

export type BlockStatus = "stuck" | "waiting";

/**
 * Stuck (red, Agent Ops should act) or waiting (its blockers are active work
 * already, no alarm): the Blocked page distinction (`docs/microvac/decisions.md`).
 * - `agent_failed` (own run, or `blocked_by_child` whose leaf is `agent_failed`): stuck.
 * - `blocked_by_child` whose leaf awaits a human answer: waiting.
 * - Otherwise, `blockerAttention.state === "covered"` is waiting, anything else
 *   (including no `blockerAttention` at all — blocked with no open blocker) is stuck.
 */
export function blockStatus(task: BlockedTask): BlockStatus {
  const reason = task.blockReason;
  if (reason?.id === "agent_failed") return "stuck";
  if (reason?.id === "blocked_by_child") {
    const leaf = reason.detail?.reasonId;
    if (leaf === "agent_failed") return "stuck";
    if (leaf === "awaiting_human_answer") return "waiting";
  }
  if (task.blockerAttention) return task.blockerAttention.state === "covered" ? "waiting" : "stuck";
  return "stuck";
}

/** What a waiting task is waiting on, in a few words ("waiting on MON-1148"). */
export function waitingOnText(task: BlockedTask): string | null {
  const reason = task.blockReason;
  const where = reason?.detail?.identifier ?? reason?.detail?.title;
  if (where) return `waiting on ${where}`;
  const terminal = task.blockerAttention?.terminalBlocker;
  if (terminal) return `waiting on ${terminal.identifier ?? terminal.title ?? "another task"}`;
  return null;
}

/** Tasks genuinely stuck among `groups`: what the sidebar pastille counts. */
export function countStuckTasks(groups: readonly BlockedGroup[]): number {
  return groups.reduce((sum, group) => sum + group.tasks.filter((task) => blockStatus(task) === "stuck").length, 0);
}

/**
 * The Blocked page's list: tasks with a block reason other than
 * `awaiting_human_answer` and tasks set to `blocked`, each once, grouped by reason (`docs/microvac/decisions.md`).
 * A task moved to `backlog` is excluded, even if a stale reason still clings to it.
 * Groups follow the reason priority; inside a group, stuck tasks come first, then
 * the task blocked the longest (oldest `updatedAt`).
 */
export function groupBlockedTasks(
  lists: readonly (readonly BlockedTask[] | undefined)[],
  label: (reasonId: string, fallback?: string) => string,
): BlockedGroup[] {
  const tasks = new Map<string, BlockedTask>();
  for (const list of lists) for (const task of list ?? []) if (!tasks.has(task.id) || task.blockReason) tasks.set(task.id, task);
  const groups = new Map<string, BlockedGroup & { rank: number }>();
  for (const task of tasks.values()) {
    if (task.status === EXCLUDED_STATUS) continue;
    if (!task.blockReason && task.status !== "blocked") continue;
    if (task.blockReason?.id === DECISION_REASON) continue;
    const id = task.blockReason?.id ?? STATUS_BLOCKED_GROUP;
    let group = groups.get(id);
    if (!group) {
      const name = task.blockReason ? label(task.blockReason.id, task.blockReason.label) : "Status: blocked";
      group = { id, label: name, tasks: [], rank: groupRank(task) };
      groups.set(id, group);
    }
    group.tasks.push(task);
  }
  return [...groups.values()]
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .map(({ rank: _rank, ...group }) => ({
      ...group,
      tasks: group.tasks.sort((a, b) => {
        const statusOrder = (blockStatus(a) === "stuck" ? 0 : 1) - (blockStatus(b) === "stuck" ? 0 : 1);
        return statusOrder || Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || a.id.localeCompare(b.id);
      }),
    }));
}

/** What the task waits on, in a few words: "blocked by MON-965", the reason's text, ... */
export function blockedDetail(task: BlockedTask): string | null {
  const detail = task.blockReason?.detail;
  const where = detail?.identifier ?? detail?.title;
  if (where) return `blocked by ${where}`;
  if (detail?.text) return detail.text;
  const blockers = (task.blockedBy ?? []).map((blocker) => blocker.identifier ?? blocker.title);
  return blockers.length > 0 ? `blocked by ${blockers.join(", ")}` : null;
}

/** The subtask "Report to agent" creates for `task`. */
export function reportSubtask(task: BlockedTask, agentId: string, reason: string | null) {
  const name = task.identifier ?? task.title;
  return {
    parentId: task.id,
    title: `Unblock ${name}: ${task.title}`,
    description: [`${name} is blocked${reason ? `: ${reason}` : "."}`, "Find what it waits on and unblock it, or say why it cannot be unblocked."].join("\n\n"),
    status: "todo",
    assigneeAgentId: agentId,
  };
}
