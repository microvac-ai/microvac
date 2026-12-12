import { useMemo } from "react";
import { api, tasks, useQuery } from "@microvac/ui";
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

/** All-companies mode (ADR 0026): one shared query key, not tied to any single company. */
const ALL_COMPANIES_BLOCKED_QUERY_KEY = ["microvac", "all-companies", "blocked"] as const;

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
 * and its count both read it. In « All companies » mode (ADR 0026) the
 * underlying tasks come from every accessible company instead of the single
 * selected one.
 */
export function useBlockedTasks(companyId: string | null, allCompanies = false): BlockedTasksState {
  const query = useQuery({
    queryKey: blockedTasksQueryKey(companyId ?? ""),
    queryFn: () =>
      Promise.all([
        tasks.list(companyId!, { blockReason: "*", includeBlockedBy: true }),
        tasks.list(companyId!, { status: "blocked", includeBlockedBy: true }),
      ]),
    enabled: Boolean(companyId) && !allCompanies,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const allCompaniesQuery = useQuery({
    queryKey: ALL_COMPANIES_BLOCKED_QUERY_KEY,
    queryFn: () => api.get<{ items: BlockedTask[] }>("/microvac/all-companies/blocked").then((body) => [body.items] as const),
    enabled: allCompanies,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const active = allCompanies ? allCompaniesQuery : query;
  const cards = useMemo(() => buildCauseCards(active.data ?? []), [active.data]);
  const groups = useMemo(() => groupCauseCardsByBadge(cards), [cards]);
  const chronological = useMemo(() => sortCauseCardsChronologically(cards), [cards]);
  return {
    groups,
    chronological,
    total: cards.length,
    stuckTotal: countStuckCauses(cards),
    isLoading: allCompanies ? active.isPending : Boolean(companyId) && active.isPending,
    error: active.error instanceof Error ? active.error : active.error ? new Error(String(active.error)) : null,
    refetch: () => void active.refetch(),
  };
}

/**
 * Navigation count of the Blocked page; `undefined` until loaded. Counts
 * causes needing Agent Ops only — a cause merely waiting on active work or
 * on a human is not an alarm (`docs/microvac/decisions.md`); the badge
 * disappears rather than turning neutral when none remain (`SidebarNavItem`
 * hides a 0 badge). In « All companies » mode (ADR 0026) it covers every
 * accessible company instead of the single selected one.
 */
export function useBlockedCount({ companyId, allCompanies }: { companyId: string | null; allCompanies?: boolean }): number | undefined {
  const state = useBlockedTasks(companyId, allCompanies);
  if ((!allCompanies && !companyId) || state.isLoading || state.error) return undefined;
  return state.stuckTotal;
}
