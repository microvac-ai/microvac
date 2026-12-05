import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DecisionCardType, DecisionHueToken, DecisionTypeColorPrefs } from "@paperclipai/shared";
import { defaultDecisionTypeColorPrefs } from "../lib/decision-type-colors";
import { useCompany } from "../context/CompanyContext";
import { companiesApi } from "../api/companies";
import { queryKeys } from "../lib/queryKeys";

/**
 * MON-1244 — the company-wide "colour by decision type" setting (Réglages
 * généraux > Apparence). Elevated from the per-browser `localStorage`
 * preference introduced in MON-1225: every viewer in the company reads and
 * writes the same value through `PATCH /companies/:companyId`, so every
 * mounted instance (settings page, card) stays in sync via the company
 * query cache — no separate event bus needed, unlike the old per-tab
 * `localStorage` event.
 *
 * A browser that had already opted in locally is not migrated: the company
 * setting takes over as the single source of truth and the old
 * `localStorage` key becomes inert (see MON-1244 for the reasoning).
 */
export function useDecisionTypeColorPrefs() {
  const { selectedCompany, selectedCompanyId } = useCompany();
  const queryClient = useQueryClient();

  const prefs: DecisionTypeColorPrefs =
    selectedCompany?.decisionTypeColorPrefs ?? defaultDecisionTypeColorPrefs();

  const mutation = useMutation({
    mutationFn: (next: DecisionTypeColorPrefs) =>
      companiesApi.update(selectedCompanyId!, { decisionTypeColorPrefs: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
    },
  });

  const setEnabled = useCallback(
    (enabled: boolean) => {
      mutation.mutate({ ...prefs, enabled });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mutation, prefs.enabled, prefs.colors.grill_question, prefs.colors.gate_confirmation, prefs.colors.artifact_validation],
  );

  const setColor = useCallback(
    (type: DecisionCardType, hue: DecisionHueToken) => {
      mutation.mutate({ ...prefs, colors: { ...prefs.colors, [type]: hue } });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mutation, prefs.enabled, prefs.colors.grill_question, prefs.colors.gate_confirmation, prefs.colors.artifact_validation],
  );

  const resetToRecommended = useCallback(() => {
    const recommended = defaultDecisionTypeColorPrefs().colors;
    mutation.mutate({ ...prefs, colors: recommended });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutation, prefs.enabled]);

  return { prefs, setEnabled, setColor, resetToRecommended, isSaving: mutation.isPending, error: mutation.error };
}
