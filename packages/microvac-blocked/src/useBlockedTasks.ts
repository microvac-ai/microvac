import { useMemo } from "react";
import { blockReasons, tasks, useQuery } from "@microvac/ui";
import { countStuckTasks, groupBlockedTasks, sortBlockedTasksChronologically, type BlockedGroup } from "./model.js";
import type { BlockedTask } from "./types.js";

/** The list refreshes on its own every minute and when the tab regains focus. */
const REFRESH_MS = 60_000;

/** Under the upstream `issues` key, so upstream task changes refresh the page too. */
export function blockedTasksQueryKey(companyId: string) {
  return ["issues", companyId, "microvac-blocked"] as const;
}

export interface BlockedTasksState {
  groups: BlockedGroup[];
  /** The chronological view (MON-1157): same tasks, one flat list, most recently updated first. */
  chronological: BlockedTask[];
  /** Every task listed on the page: stuck and waiting tasks both. */
  total: number;
  /** Stuck tasks only: what the sidebar pastille counts. */
  stuckTotal: number;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

/**
 * Tasks with any registered block reason, plus tasks set to `blocked`
 * without one, grouped. The page and its count both read it.
 */
export function useBlockedTasks(companyId: string | null): BlockedTasksState {
  const query = useQuery({
    queryKey: blockedTasksQueryKey(companyId ?? ""),
    queryFn: () =>
      Promise.all([
        tasks.list(companyId!, { blockReason: "*", includeBlockedBy: true }),
        tasks.list(companyId!, { status: "blocked", includeBlockedBy: true }),
      ]),
    enabled: Boolean(companyId),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const groups = useMemo(() => groupBlockedTasks(query.data ?? [], blockReasons.label), [query.data]);
  const chronological = useMemo(() => sortBlockedTasksChronologically(query.data ?? []), [query.data]);
  return {
    groups,
    chronological,
    total: groups.reduce((sum, group) => sum + group.tasks.length, 0),
    stuckTotal: countStuckTasks(groups),
    isLoading: Boolean(companyId) && query.isPending,
    error: query.error instanceof Error ? query.error : query.error ? new Error(String(query.error)) : null,
    refetch: () => void query.refetch(),
  };
}

/**
 * Navigation count of the Blocked page; `undefined` until loaded. Counts
 * stuck tasks only — a task merely waiting on active work is not an alarm
 * (`docs/microvac/decisions.md`); the badge disappears rather than turning
 * neutral when only waiting tasks remain (`SidebarNavItem` hides a 0 badge).
 */
export function useBlockedCount({ companyId }: { companyId: string | null }): number | undefined {
  const state = useBlockedTasks(companyId);
  return state.isLoading || state.error ? undefined : state.stuckTotal;
}
