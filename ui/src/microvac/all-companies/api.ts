import type { AttentionItem, CompactIssue, DashboardSummary, Goal } from "@paperclipai/shared";
import { api } from "@/api/client";

export interface AllCompaniesPage<T> {
  items: T[];
  nextOffset: number | null;
}

export type AllCompaniesIssueFilters = Record<string, string | number | undefined>;

function query(filters: AllCompaniesIssueFilters): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(name, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Reads across every company the person belongs to (ADR 0026). */
export const allCompaniesApi = {
  issues: (filters: AllCompaniesIssueFilters) =>
    api.get<AllCompaniesPage<CompactIssue>>(`/microvac/all-companies/issues${query(filters)}`),
  decisions: () => api.get<AllCompaniesPage<AttentionItem> & { failedCompanies?: { id: string; name: string; issuePrefix: string }[] }>("/microvac/all-companies/decisions"),
  goals: () => api.get<{ items: Goal[] }>("/microvac/all-companies/goals"),
  dashboard: () => api.get<{ items: DashboardSummary[] }>("/microvac/all-companies/dashboard"),
};

export const allCompaniesQueryKeys = {
  issues: (filters: AllCompaniesIssueFilters) => ["microvac", "all-companies", "issues", filters] as const,
  decisions: ["microvac", "all-companies", "decisions"] as const,
  goals: ["microvac", "all-companies", "goals"] as const,
  dashboard: ["microvac", "all-companies", "dashboard"] as const,
};
