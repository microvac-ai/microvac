import { t } from "./i18n.js";
import type { BlockedTask, BlockerAttentionReason } from "./types.js";

/** Tasks waiting on a human answer are on the Decisions page, not here. */
export const DECISION_REASON = "awaiting_human_answer";
/** A sealed vault (ADR 0023): a human unlocks it from the card on the task. */
const VAULT_SEALED_REASON = "vault_sealed";
/** A task waiting on a project a person paused or snoozed (ADR 0030): no one has to act. */
const PAUSED_PROJECT_REASON = "blocked_by_paused_project";

/** A task set to `backlog` was deliberately shelved: never on the Blocked page. */
const EXCLUDED_STATUS = "backlog";

/**
 * The page's sort choice (MON-1157): grouped by badge (default), or one flat
 * list by recency. Persisted per company, see `sortModeStorageKey`.
 */
export type SortMode = "by_type" | "chronological";
export const DEFAULT_SORT_MODE: SortMode = "by_type";

const SORT_MODE_STORAGE_PREFIX = "paperclip:microvac-blocked:sort-mode";

/** Browser storage key for the sort mode, namespaced by company (MON-1157). */
export function sortModeStorageKey(companyId: string): string {
  return `${SORT_MODE_STORAGE_PREFIX}:${companyId}`;
}

/** The saved sort mode for `companyId`, else `DEFAULT_SORT_MODE`; never throws. */
export function readSortMode(companyId: string): SortMode {
  try {
    return localStorage.getItem(sortModeStorageKey(companyId)) === "chronological" ? "chronological" : DEFAULT_SORT_MODE;
  } catch {
    return DEFAULT_SORT_MODE;
  }
}

/** Saves the sort mode for `companyId`; a storage failure (quota, private mode) is silent. */
export function writeSortMode(companyId: string, mode: SortMode): void {
  try {
    localStorage.setItem(sortModeStorageKey(companyId), mode);
  } catch {
    // Storage denied or full: the choice just does not survive a reload.
  }
}

/**
 * The tasks the Blocked page lists, deduped and filtered: a block reason
 * other than `awaiting_human_answer`, or set to `blocked` (and not shelved
 * to `backlog`). Shared by every view so they never disagree on which tasks
 * belong on the page.
 */
function collectBlockedTasks(lists: readonly (readonly BlockedTask[] | undefined)[]): BlockedTask[] {
  const tasks = new Map<string, BlockedTask>();
  for (const list of lists) for (const task of list ?? []) if (!tasks.has(task.id) || task.blockReason) tasks.set(task.id, task);
  const out: BlockedTask[] = [];
  for (const task of tasks.values()) {
    if (task.status === EXCLUDED_STATUS) continue;
    if (!task.blockReason && task.status !== "blocked") continue;
    if (task.blockReason?.id === DECISION_REASON) continue;
    out.push(task);
  }
  return out;
}

/**
 * Three values minimum (MON-1195): who (if anyone) has to act next on a
 * cause. `agent_failed` is the alarm (red, Agent Ops should act); the other
 * two are informational, no alarm.
 */
export type CauseBadge = "awaiting_human" | "agent_running" | "agent_failed" | "project_paused";

/** Most actionable first: a human or Agent Ops reading top-to-bottom sees the alarms first. */
export const CAUSE_BADGE_ORDER: readonly CauseBadge[] = ["agent_failed", "awaiting_human", "agent_running", "project_paused"];

/** The badge's label in the UI language. */
export function causeBadgeLabel(badge: CauseBadge): string {
  switch (badge) {
    case "agent_failed": return t("badge.agentFailed");
    case "awaiting_human": return t("badge.awaitingHuman");
    case "agent_running": return t("badge.agentRunning");
    case "project_paused": return t("badge.projectPaused");
    default: return badge;
  }
}

/** One link of a cause's breadcrumb; the last link may not itself be a blocked task. */
export interface ChainLink {
  id: string;
  identifier: string | null;
  title: string | null;
  status?: string | null;
  blockerAttention?: BlockedTask["blockerAttention"];
}

export interface CauseCard {
  /** Stable id for the card: the root cause issue's id, or the lone task's id. */
  id: string;
  identifier: string | null;
  title: string | null;
  badge: CauseBadge;
  /** Canonical terminal reason from blockerAttention; null for legacy payloads. */
  reason: BlockerAttentionReason;
  /** Root first, root cause last; every link is clickable, including a non-blocked terminal. */
  chain: ChainLink[];
  /** The blocked tasks behind this cause, same root-first order as `chain` (minus a non-blocked terminal). */
  tasks: BlockedTask[];
  /** Most recent `updatedAt` among `tasks`, for recency sort. */
  updatedAtMs: number;
}

/** The next task down the chain (the child this task is blocked on), when known. */
function directBlockerId(task: BlockedTask): string | null {
  return task.blockReason?.id === "blocked_by_child" ? (task.blockReason.detail?.issueId ?? null) : null;
}

/**
 * The reason that actually explains a chain's end: a task's own reason, or
 * (for `blocked_by_child`) the reason found on the descendant it inherited
 * from — already computed server-side, never reclassified here.
 */
function effectiveReasonId(task: BlockedTask): string | null {
  if (task.blockReason?.id === "blocked_by_child") return task.blockReason.detail?.reasonId ?? null;
  return task.blockReason?.id ?? null;
}

/**
 * The cause's badge (MON-1195), derived from the deepest task's own
 * `blockReason.id` (or its inherited leaf reason) and, failing that, from
 * `blockerAttention.state` — no new classification, same signals `blockStatus`
 * used before, split into three values instead of two.
 */
const NEEDS_ATTENTION_REASONS = new Set<BlockerAttentionReason>([
  "stalled_review",
  "attention_required",
  "agent_failed",
]);

/** Five final server reasons are ordinary waits rather than action-required blockers. */
const NORMAL_WAIT_REASONS = new Set<BlockerAttentionReason>([
  "active_child",
  "active_dependency",
  "scheduled_monitor",
]);

/** Prefer the server's canonical reason; an in-review monitor still needs review attention. */
function finalReasonFor(orderedTasks: readonly BlockedTask[]): BlockerAttentionReason {
  const reason = orderedTasks.find((task) => task.blockerAttention?.reason != null)?.blockerAttention?.reason ?? null;
  if (!reason) return null;
  const terminalStatus = orderedTasks.map((task) => task.blockerAttention?.terminalBlocker?.status).find(Boolean)
    ?? orderedTasks[orderedTasks.length - 1]?.status;
  if (reason === "scheduled_monitor" && terminalStatus === "in_review") return "stalled_review";
  return reason;
}

function causeBadgeFor(orderedTasks: readonly BlockedTask[], reason: BlockerAttentionReason): CauseBadge {
  if (reason && NEEDS_ATTENTION_REASONS.has(reason)) return "agent_failed";
  if (reason === "pending_decision") return "awaiting_human";
  if (reason === "ready_to_resume") return "agent_running";
  if (reason && NORMAL_WAIT_REASONS.has(reason)) return "agent_running";
  const last = orderedTasks[orderedTasks.length - 1];
  const leaf = last ? effectiveReasonId(last) : null;
  if (leaf === "agent_failed") return "agent_failed";
  if (leaf === DECISION_REASON || leaf === VAULT_SEALED_REASON) return "awaiting_human";
  // Deliberate: the project waits for its resume, not an alarm (ADR 0030).
  if (leaf === PAUSED_PROJECT_REASON) return "project_paused";
  const attention = orderedTasks.map((task) => task.blockerAttention).find((value) => value);
  if (attention?.state === "covered") return "agent_running";
  return "agent_failed";
}

/** The root cause a task's chain ends at: the sampled terminal blocker, else the task itself. */
function causeKeyFor(task: BlockedTask): string {
  return task.blockerAttention?.terminalBlocker?.id ?? task.id;
}

/**
 * Orders a cause's tasks root first, following each task's direct blocker to
 * the next (`directBlockerId`). Defensive against cycles or a missing link:
 * every task is kept, orphans are appended at the end rather than dropped.
 */
function orderChain(tasks: readonly BlockedTask[]): BlockedTask[] {
  const byId = new Map(tasks.map((task) => [task.id, task] as const));
  const pointedTo = new Set(
    tasks.map((task) => directBlockerId(task)).filter((id): id is string => id !== null && byId.has(id)),
  );
  const root = tasks.find((task) => !pointedTo.has(task.id)) ?? tasks[0];
  const ordered: BlockedTask[] = [];
  const visited = new Set<string>();
  let current: BlockedTask | undefined = root;
  while (current && !visited.has(current.id)) {
    ordered.push(current);
    visited.add(current.id);
    const nextId = directBlockerId(current);
    current = nextId ? byId.get(nextId) : undefined;
  }
  for (const task of tasks) if (!visited.has(task.id)) ordered.push(task);
  return ordered;
}

/**
 * One card per root cause (MON-1195): a chain of N blocked tickets leading to
 * the same cause collapses into a single `CauseCard`, titled by the ticket at
 * the end of the chain (even when it is not itself blocked), with its badge,
 * and the full breadcrumb. A blocked task outside any chain keeps its own
 * card (a chain of one).
 */
export function buildCauseCards(lists: readonly (readonly BlockedTask[] | undefined)[]): CauseCard[] {
  const byCause = new Map<string, BlockedTask[]>();
  for (const task of collectBlockedTasks(lists)) {
    const key = causeKeyFor(task);
    const members = byCause.get(key) ?? [];
    members.push(task);
    byCause.set(key, members);
  }

  const cards: CauseCard[] = [];
  for (const [causeKey, members] of byCause) {
    const ordered = orderChain(members);
    const reason = finalReasonFor(ordered);
    const chain: ChainLink[] = ordered.map((task) => ({
      id: task.id,
      identifier: task.identifier,
      title: task.title,
      status: task.status,
      blockerAttention: task.blockerAttention,
    }));
    const lastOrdered = ordered[ordered.length - 1]!;
    const terminal = lastOrdered.blockerAttention?.terminalBlocker;
    if (terminal && terminal.id !== lastOrdered.id) {
      chain.push({ id: terminal.id, identifier: terminal.identifier ?? null, title: terminal.title ?? null, status: terminal.status ?? null });
    }
    const tip = chain[chain.length - 1]!;
    cards.push({
      id: causeKey,
      identifier: tip.identifier,
      title: tip.title,
      badge: causeBadgeFor(ordered, reason),
      reason,
      chain,
      tasks: ordered,
      updatedAtMs: Math.max(...ordered.map((task) => Date.parse(task.updatedAt || "") || 0)),
    });
  }
  return cards;
}

/** Causes genuinely needing Agent Ops: what the sidebar pastille counts. */
export function countStuckCauses(cards: readonly CauseCard[]): number {
  return cards.filter((card) => card.reason === "agent_failed" || (!card.reason && card.badge === "agent_failed")).length;
}

export function isNormalWaitingReason(reason: BlockerAttentionReason): boolean {
  return reason != null && NORMAL_WAIT_REASONS.has(reason);
}

export function isActionRequired(card: CauseCard): boolean {
  return card.reason ? !isNormalWaitingReason(card.reason) : card.badge === "agent_failed";
}

export function causeReasonLabel(reason: BlockerAttentionReason): string | null {
  return reason ? t(`reason.${reason}`) : null;
}

function compareCauseCardsByRecency(a: CauseCard, b: CauseCard): number {
  return b.updatedAtMs - a.updatedAtMs || a.id.localeCompare(b.id);
}

export interface CauseCardGroup {
  badge: CauseBadge;
  label: string;
  cards: CauseCard[];
}

/** By type (default, MON-1157 now reinterpreted for cards): one section per badge, most urgent first. */
export function groupCauseCardsByBadge(cards: readonly CauseCard[]): CauseCardGroup[] {
  const buckets = new Map<CauseBadge, CauseCard[]>();
  for (const card of cards) {
    const list = buckets.get(card.badge) ?? [];
    list.push(card);
    buckets.set(card.badge, list);
  }
  const groups: CauseCardGroup[] = [];
  for (const badge of CAUSE_BADGE_ORDER) {
    const list = buckets.get(badge);
    if (!list || list.length === 0) continue;
    groups.push({ badge, label: causeBadgeLabel(badge), cards: [...list].sort(compareCauseCardsByRecency) });
  }
  return groups;
}

/** Chronological (MON-1157): the same causes, one flat list, most recently updated first. */
export function sortCauseCardsChronologically(cards: readonly CauseCard[]): CauseCard[] {
  return [...cards].sort(compareCauseCardsByRecency);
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
