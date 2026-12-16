import type { HomeDashboardQuery, HomeDashboardResult } from "@paperclipai/shared";
import { api } from "@/api/client";

/**
 * MON-1636: UI client for the home aggregation API (MON-1635,
 * `docs/microvac/home-dashboard.md`).
 */
function toQueryString(query: HomeDashboardQuery): string {
  const params = new URLSearchParams();
  if (query.groupBy) params.set("groupBy", query.groupBy);
  if (query.since) params.set("since", query.since);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const homeDashboardApi = {
  get: (companyId: string, query: HomeDashboardQuery) =>
    api.get<HomeDashboardResult>(`/companies/${companyId}/home-dashboard${toQueryString(query)}`),
  recordVisit: (companyId: string) => api.put<void>(`/companies/${companyId}/home-dashboard/visit`, {}),
};

export const homeDashboardQueryKeys = {
  get: (companyId: string, query: HomeDashboardQuery) => ["microvac", "home-dashboard", companyId, query] as const,
};