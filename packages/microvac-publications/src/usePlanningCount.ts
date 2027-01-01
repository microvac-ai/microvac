import { api, queryKeys, useQuery, type Publication } from "@microvac/ui";

/**
 * The Planification menu badge (MON-2211, slice B.2): pending advance
 * requests plus content still waiting on a send date, matching what the
 * page's own banner and "En attente d'une date" section show. `undefined`
 * until loaded (`SidebarNavItem` hides a 0 badge, `PageSlot` keeps the
 * placeholder while the count is `undefined`).
 */
const DATE_AWAITING_STATUS = "send_authorization";

/** The list refreshes on its own every minute and when the tab regains focus, so an expiring advance request drops out on its own. */
const REFRESH_MS = 60_000;

function isPendingAdvance(publication: Publication, now: number): boolean {
  return publication.status === "scheduled" && publication.requestedScheduledAt !== null && new Date(publication.requestedScheduledAt).getTime() > now;
}

export function usePlanningCount({ companyId }: { companyId: string | null; allCompanies?: boolean }): number | undefined {
  const query = useQuery({
    queryKey: queryKeys.publications.list(companyId ?? ""),
    queryFn: () => api.get<Publication[]>(`/companies/${companyId}/publications`),
    enabled: Boolean(companyId),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  if (!companyId || query.isPending || query.error) return undefined;
  const now = Date.now();
  return (query.data ?? []).filter((item) => item.status === DATE_AWAITING_STATUS || isPendingAdvance(item, now)).length;
}
