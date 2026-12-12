import { useMemo } from "react";
import { api, decisions, queryKeys, useQueries, useQuery } from "@microvac/ui";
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
  failedCompanies: { id: string; name: string; issuePrefix: string }[];
  refetch: () => void;
}

/**
 * The native Decisions page's data: the three audience views of the attention
 * feed (whole lists, snoozed cards included), merged into one list. The page
 * and its navigation badge both read it, so the badge always matches the page.
 */
export function useNativeDecisions(companyId: string | null, allCompanies = false): NativeDecisionsState {
  const results = useQueries({
    queries: DECISION_FEED_VIEWS.map((view) => ({
      queryKey: nativeDecisionsQueryKey(companyId ?? "", view),
      queryFn: () => decisions.listAttention(companyId!, { view, all: true, includeDismissed: true }),
      enabled: Boolean(companyId),
      refetchInterval: REFRESH_MS,
      refetchOnWindowFocus: true,
    })),
  });
  const allCompaniesFeed = useQuery({
    queryKey: ["microvac", "all-companies", "decisions", "native"],
    queryFn: () => api.get<{ items: import("./types.js").AttentionItem[]; failedCompanies?: NativeDecisionsState["failedCompanies"] }>("/microvac/all-companies/decisions?includeDismissed=true"),
    enabled: allCompanies,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const mine = allCompanies ? undefined : results[0]?.data?.items;
  const unassigned = allCompanies ? undefined : results[1]?.data?.items;
  const company = allCompanies ? allCompaniesFeed.data?.items : results[2]?.data?.items;
  const fetchedAt = Math.max(0, ...results.map((result) => result.dataUpdatedAt));
  const list = useMemo(() => {
    const feeds: DecisionFeeds = { mine, unassigned, company };
    return collectDecisions(feeds, Math.max(fetchedAt, Date.now()), decisions.foldObligations);
  }, [mine, unassigned, company, fetchedAt]);
  const failed = allCompanies ? allCompaniesFeed.error : results.find((result) => result.error)?.error;
  const error = failed ? (failed instanceof Error ? failed : new Error(String(failed))) : null;
  return {
    ...list,
    isLoading: allCompanies ? allCompaniesFeed.isPending : Boolean(companyId) && results.some((result) => result.isPending),
    error,
    failedCompanies: allCompanies ? allCompaniesFeed.data?.failedCompanies ?? [] : [],
    refetch: () => {
      if (allCompanies) void allCompaniesFeed.refetch();
      else for (const result of results) void result.refetch();
    },
  };
}

/**
 * The navigation badge of the native page: the open decisions it lists.
 * In « All companies » mode (ADR 0026) it covers every accessible company
 * instead of the single selected one.
 */
export function useNativeDecisionCount(
  { companyId, allCompanies }: { companyId: string | null; allCompanies?: boolean },
): number | undefined {
  const { open, isLoading, error } = useNativeDecisions(companyId, allCompanies);
  if ((!allCompanies && !companyId) || isLoading || error) return undefined;
  return open.length;
}
