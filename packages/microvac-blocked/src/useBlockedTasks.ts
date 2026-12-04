import { useMemo } from "react";
import { tasks, useQuery } from "@microvac/ui";
import {
  buildCauseCards,
  countStuckCauses,
  groupCauseCardsByBadge,
  sortCauseCardsChronologically,
  type CauseCard,
  type CauseCardGroup,
} from "./model.js";
import type { BlockedTask } from "./types.js";

/** The list refreshes on its own every minute and when the tab regains focus. */
const REFRESH_MS = 60_000;

/** Under the upstream `issues` key, so upstream task changes refresh the page too. */
export function blockedTasksQueryKey(companyId: string) {
  return ["issues", companyId, "microvac-blocked"] as const;
}

export interface BlockedTasksState {
  /** By type (MON-1195): one section per badge, most urgent first. */
  groups: CauseCardGroup[];
  /** The chronological view (MON-1157): same causes, one flat list, most recently updated first. */
  chronological: CauseCard[];
  /** Every cause listed on the page. */
  total: number;
  /** Causes genuinely needing Agent Ops (`agent_failed` badge): what the sidebar pastille counts. */
  stuckTotal: number;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

/**
 * Tasks with any registered block reason, plus tasks set to `blocked`
 * without one, collapsed into one card per root cause (MON-1195). The page
 * and its count both read it.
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
  const cards = useMemo(() => buildCauseCards(query.data ?? []), [query.data]);
  const groups = useMemo(() => groupCauseCardsByBadge(cards), [cards]);
  const chronological = useMemo(() => sortCauseCardsChronologically(cards), [cards]);
  return {
    groups,
    chronological,
    total: cards.length,
    stuckTotal: countStuckCauses(cards),
    isLoading: Boolean(companyId) && query.isPending,
    error: query.error instanceof Error ? query.error : query.error ? new Error(String(query.error)) : null,
    refetch: () => void query.refetch(),
  };
}

/**
 * Navigation count of the Blocked page; `undefined` until loaded. Counts
 * causes needing Agent Ops only — a cause merely waiting on active work or
 * on a human is not an alarm (`docs/microvac/decisions.md`); the badge
 * disappears rather than turning neutral when none remain (`SidebarNavItem`
 * hides a 0 badge).
 */
export function useBlockedCount({ companyId }: { companyId: string | null }): number | undefined {
  const state = useBlockedTasks(companyId);
  return state.isLoading || state.error ? undefined : state.stuckTotal;
}
