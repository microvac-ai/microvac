import { useMemo } from "react";
import { decisions, queryKeys, useQueries } from "@microvac/ui";
import { collectDecisions, DECISION_FEED_VIEWS, type DecisionFeeds, type DecisionList } from "./model.js";

/** Live updates: the feed refreshes on its own every minute and when the tab regains focus. */
const REFRESH_MS = 60_000;

/**
 * Under the upstream `attention` key, so every upstream invalidation (an
 * answer, a live update, the issue thread) refreshes the native page too.
 */
export function nativeDecisionsQueryKey(companyId: string, view: string) {
  return [...queryKeys.attention(companyId), "microvac-native", view] as const;
}

export interface NativeDecisionsState extends DecisionList {
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

/**
 * The native Decisions page's data: the three audience views of the attention
 * feed (whole lists, snoozed cards included), merged into one list. The page
 * and its navigation badge both read it, so the badge always matches the page.
 */
export function useNativeDecisions(companyId: string | null): NativeDecisionsState {
  const results = useQueries({
    queries: DECISION_FEED_VIEWS.map((view) => ({
      queryKey: nativeDecisionsQueryKey(companyId ?? "", view),
      queryFn: () => decisions.listAttention(companyId!, { view, all: true, includeDismissed: true }),
      enabled: Boolean(companyId),
      refetchInterval: REFRESH_MS,
      refetchOnWindowFocus: true,
    })),
  });
  const mine = results[0]?.data?.items;
  const unassigned = results[1]?.data?.items;
  const company = results[2]?.data?.items;
  const fetchedAt = Math.max(0, ...results.map((result) => result.dataUpdatedAt));
  const list = useMemo(() => {
    const feeds: DecisionFeeds = { mine, unassigned, company };
    return collectDecisions(feeds, Math.max(fetchedAt, Date.now()), decisions.foldObligations);
  }, [mine, unassigned, company, fetchedAt]);
  const failed = results.find((result) => result.error)?.error;
  const error = failed ? (failed instanceof Error ? failed : new Error(String(failed))) : null;
  return {
    ...list,
    isLoading: Boolean(companyId) && results.some((result) => result.isPending),
    error,
    refetch: () => {
      for (const result of results) void result.refetch();
    },
  };
}

/** The navigation badge of the native page: the open decisions it lists. */
export function useNativeDecisionCount({ companyId }: { companyId: string | null }): number | undefined {
  const { open, isLoading, error } = useNativeDecisions(companyId);
  if (!companyId || isLoading || error) return undefined;
  return open.length;
}
