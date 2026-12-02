import type { Issue } from "@paperclipai/shared";

/** Reasons the task filter offers: Microvac's defaults; a plugin's reason is filterable through the API. */
export const FILTERABLE_BLOCK_REASONS = ["awaiting_human_answer", "agent_failed", "blocked_by_child"] as const;

/** Keeps the tasks whose block reason is one of `reasonIds`; every task when the list is empty. */
export function filterByBlockReasons<T extends Pick<Issue, "blockReason">>(issues: T[], reasonIds: readonly string[] | undefined): T[] {
  if (!reasonIds || reasonIds.length === 0) return issues;
  return issues.filter((issue) => issue.blockReason != null && reasonIds.includes(issue.blockReason.id));
}

/** The `blockReasons` part of a saved filter state; absent when none is selected, so older states compare equal. */
export function normalizeBlockReasonFilter(value: unknown): { blockReasons?: string[] } {
  const ids = Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  return ids.length > 0 ? { blockReasons: ids } : {};
}
