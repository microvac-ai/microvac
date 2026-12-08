import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DashboardActivitySummaryPrefs } from "@paperclipai/shared";
import { defaultDashboardActivitySummaryPrefs } from "@paperclipai/shared";
import { useCompany } from "../context/CompanyContext";
import { companiesApi } from "../api/companies";
import { queryKeys } from "../lib/queryKeys";

/**
 * MON-1346 — the Dashboard's periodic "activity since last period" summary
 * card: a company-wide toggle + rolling-window period (hours), mirroring
 * `useDecisionTypeColorPrefs` (MON-1244)'s company-setting shape. Every
 * viewer reads and writes the same value through `PATCH /companies/:id`;
 * generation itself runs server-side on an autonomous cadence (see
 * `dashboard-activity-summary-worker.ts`), never per-user "last visit".
 */
export function useDashboardActivitySummaryPrefs() {
  const { selectedCompany, selectedCompanyId } = useCompany();
  const queryClient = useQueryClient();

  const prefs: DashboardActivitySummaryPrefs =
    selectedCompany?.dashboardActivitySummaryPrefs ?? defaultDashboardActivitySummaryPrefs();

  const mutation = useMutation({
    mutationFn: (next: DashboardActivitySummaryPrefs) =>
      companiesApi.update(selectedCompanyId!, { dashboardActivitySummaryPrefs: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
    },
  });

  const setEnabled = useCallback(
    (enabled: boolean) => {
      mutation.mutate({ ...prefs, enabled });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mutation, prefs.enabled, prefs.periodHours],
  );

  const setPeriodHours = useCallback(
    (periodHours: number) => {
      mutation.mutate({ ...prefs, periodHours });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mutation, prefs.enabled, prefs.periodHours],
  );

  return { prefs, setEnabled, setPeriodHours, isSaving: mutation.isPending, error: mutation.error };
}
