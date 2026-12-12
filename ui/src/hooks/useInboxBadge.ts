import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sidebarBadgesApi } from "../api/sidebarBadges";
import type { InboxDismissal } from "@paperclipai/shared";
import { isTransientError } from "../api/errors";
import { inboxDismissalsApi } from "../api/inboxDismissals";
import { queryKeys } from "../lib/queryKeys";
import { useCompany } from "../context/CompanyContext";
import {
  useLocalInboxArchiveIssueIds,
} from "../lib/inboxArchiveCache";
import { usePublishSharedQueryData, useSharedPollingQuery } from "./useSharedPolling";
import { useCompanyListQueries } from "./useCompanyQueries";
import {
  buildInboxDismissedAtByKey,
  loadDismissedInboxAlerts,
  saveDismissedInboxAlerts,
  loadReadInboxItems,
  saveReadInboxItems,
  READ_ITEMS_KEY,
} from "../lib/inbox";

export function useDismissedInboxAlerts() {
  const [dismissed, setDismissed] = useState<Set<string>>(loadDismissedInboxAlerts);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== "paperclip:inbox:dismissed") return;
      setDismissed(loadDismissedInboxAlerts());
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const dismiss = (id: string) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(id);
      saveDismissedInboxAlerts(next);
      return next;
    });
  };

  return { dismissed, dismiss };
}

const NO_DISMISSALS: InboxDismissal[] = [];

/**
 * `fallback` is a saved list for this company (see
 * `lib/inbox-mine-reveal-sources.ts`). It stands in until the server answers,
 * and after a transient failure. While it does, `isLoading` is false and
 * `hasServerData` is false.
 *
 * `scope` is one company or several (the All companies Inbox). With several,
 * each company's dismissals are read under its own key and a write names the
 * company that owns the item; `fallback` applies to one company only.
 */
export function useInboxDismissals(
  scope: string | readonly string[] | null | undefined,
  options: { fallback?: InboxDismissal[] | null } = {},
) {
  const queryClient = useQueryClient();
  const scopeKey = typeof scope === "string" ? scope : scope?.join(",") ?? "";
  const companyIds = useMemo(() => scopeKey ? scopeKey.split(",") : [], [scopeKey]);
  const singleCompanyId = companyIds.length === 1 ? companyIds[0]! : null;
  const fallback = singleCompanyId ? options.fallback : null;

  const { data, isLoading: isQueryLoading, error } = useCompanyListQueries(companyIds, (companyId) => ({
    queryKey: queryKeys.inboxDismissals(companyId),
    queryFn: () => inboxDismissalsApi.list(companyId),
  }));
  const usesFallback = data === undefined && !!fallback && (!error || isTransientError(error));
  const dismissals = data ?? (usesFallback ? fallback! : NO_DISMISSALS);
  const isLoading = isQueryLoading && !usesFallback;

  const ownerOf = useCallback((companyId: string | undefined) => {
    const owner = companyId ?? singleCompanyId;
    if (!owner || !companyIds.includes(owner)) {
      throw new Error("An inbox dismissal must name a company of this inbox.");
    }
    return owner;
  }, [companyIds, singleCompanyId]);

  const invalidateDismissalConsumers = useCallback((companyId: string) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.inboxDismissals(companyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.sidebarBadges(companyId) });
    // The attention feed derives its rows from server-side dismissals, so any
    // dismiss/snooze/restore must re-pull it to keep the queue and curtains in sync.
    queryClient.invalidateQueries({ queryKey: queryKeys.attention(companyId) });
  }, [queryClient]);

  const dismissMutation = useMutation({
    mutationFn: ({ companyId, itemKey, fingerprint }: { companyId: string; itemKey: string; fingerprint?: string }) =>
      inboxDismissalsApi.dismiss(companyId, itemKey, fingerprint),
    onMutate: async ({ companyId, itemKey, fingerprint }) => {
      const queryKey = queryKeys.inboxDismissals(companyId);
      await queryClient.cancelQueries({ queryKey });
      // Start from what the page shows: saved dismissals stand in until the
      // first read answers, and must not be dropped by this write or its rollback.
      const previous = queryClient.getQueryData<InboxDismissal[]>(queryKey)
        ?? (usesFallback && companyId === singleCompanyId ? fallback! : NO_DISMISSALS);
      const now = new Date();
      queryClient.setQueryData(queryKey, [
        {
          id: `optimistic:${itemKey}`,
          companyId,
          userId: "me",
          itemKey,
          dismissedAt: now,
          fingerprint: fingerprint ?? null,
          createdAt: now,
          updatedAt: now,
        },
        ...previous.filter((dismissal) => dismissal.itemKey !== itemKey),
      ]);
      return { previous };
    },
    onError: (_error, { companyId }, context) => {
      if (!context) return;
      queryClient.setQueryData(queryKeys.inboxDismissals(companyId), context.previous);
    },
    onSettled: (_data, _error, { companyId }) => invalidateDismissalConsumers(companyId),
  });

  const snoozeMutation = useMutation({
    mutationFn: ({ companyId, itemKey, snoozedUntil, fingerprint }: {
      companyId: string; itemKey: string; snoozedUntil: string; fingerprint?: string;
    }) => inboxDismissalsApi.snooze(companyId, itemKey, snoozedUntil, fingerprint),
    onSettled: (_data, _error, { companyId }) => invalidateDismissalConsumers(companyId),
  });

  const restoreMutation = useMutation({
    mutationFn: ({ companyId, itemKey }: { companyId: string; itemKey: string }) =>
      inboxDismissalsApi.restore(companyId, itemKey),
    onSettled: (_data, _error, { companyId }) => invalidateDismissalConsumers(companyId),
  });

  const dismissedAtByKey = useMemo(
    () => buildInboxDismissedAtByKey(dismissals),
    [dismissals],
  );

  // Stable identities (react-query keeps `mutate` referentially stable) so
  // consumers can hand these to memoized rows without breaking memoization.
  const dismissMutate = dismissMutation.mutate;
  const snoozeMutate = snoozeMutation.mutate;
  const restoreMutate = restoreMutation.mutate;
  const dismiss = useCallback(
    (itemKey: string, fingerprint?: string, companyId?: string) =>
      dismissMutate({ companyId: ownerOf(companyId), itemKey, fingerprint }),
    [dismissMutate, ownerOf],
  );
  const snooze = useCallback(
    (itemKey: string, snoozedUntil: string, fingerprint?: string, companyId?: string) =>
      snoozeMutate({ companyId: ownerOf(companyId), itemKey, snoozedUntil, fingerprint }),
    [snoozeMutate, ownerOf],
  );
  const restore = useCallback(
    (itemKey: string, companyId?: string) => restoreMutate({ companyId: ownerOf(companyId), itemKey }),
    [restoreMutate, ownerOf],
  );

  return {
    dismissals,
    isLoading,
    hasServerData: data !== undefined,
    error,
    dismissedAtByKey,
    dismiss,
    snooze,
    restore,
    isPending: dismissMutation.isPending || snoozeMutation.isPending || restoreMutation.isPending,
  };
}

export function useReadInboxItems() {
  const [readItems, setReadItems] = useState<Set<string>>(loadReadInboxItems);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== READ_ITEMS_KEY) return;
      setReadItems(loadReadInboxItems());
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const markRead = (id: string) => {
    setReadItems((prev) => {
      const next = new Set(prev);
      next.add(id);
      saveReadInboxItems(next);
      return next;
    });
  };

  const markUnread = (id: string) => {
    setReadItems((prev) => {
      const next = new Set(prev);
      next.delete(id);
      saveReadInboxItems(next);
      return next;
    });
  };

  return { readItems, markRead, markUnread };
}

export function useInboxBadge(companyId: string | null | undefined, allCompanies = false) {
  const { companies } = useCompany();
  // All companies mode (ADR 0026): the archive scope spans every accessible
  // company instead of just the one selected, so an optimistic archive in
  // one company still hides its issue from the merged count.
  const allCompanyIds = useMemo(() => companies.map((company) => company.id), [companies]);
  const archiveScope = allCompanies ? allCompanyIds : companyId;
  const locallyArchivedIssueIds = useLocalInboxArchiveIssueIds(archiveScope);
  const badgeQueryKey = allCompanies
    ? queryKeys.sidebarBadgesAllCompanies()
    : queryKeys.sidebarBadges(companyId ?? "__disabled__");
  const enabled = allCompanies || !!companyId;
  const sharedBadges = useSharedPollingQuery({
    companyId: allCompanies ? null : companyId,
    resourceKey: "inbox-badge",
    queryKey: badgeQueryKey,
    enabled,
  });
  const { data: badges, dataUpdatedAt } = useQuery({
    queryKey: badgeQueryKey,
    queryFn: () => (allCompanies ? sidebarBadgesApi.getAllCompanies() : sidebarBadgesApi.get(companyId!)),
    enabled,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });
  usePublishSharedQueryData(sharedBadges, badges, dataUpdatedAt);

  return useMemo(() => {
    const unreadIssueIds = badges?.unreadIssueIds ?? [];
    const archivedUnread = unreadIssueIds.filter((id) => locallyArchivedIssueIds.has(id)).length;
    return {
      inbox: Math.max(0, (badges?.inbox ?? 0) - archivedUnread),
      approvals: badges?.approvals ?? 0,
      failedRuns: badges?.failedRuns ?? 0,
      joinRequests: badges?.joinRequests ?? 0,
      mineIssues: unreadIssueIds.length - archivedUnread,
      alerts: 0,
    };
  }, [badges, locallyArchivedIssueIds]);
}
