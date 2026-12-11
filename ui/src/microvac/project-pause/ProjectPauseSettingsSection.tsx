import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  defaultProjectPausePrefs,
  PROJECT_RESUME_BEHAVIOURS,
  type Company,
  type ProjectPausePrefs,
  type ProjectResumeBehaviour,
} from "@paperclipai/shared";
import { companiesApi } from "@/api/companies";
import { ToggleField } from "@/components/agent-config-primitives";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { useTranslation } from "@/i18n";
import { describeError } from "@/api/errors";
import { queryKeys } from "@/lib/queryKeys";
import { resumeBehaviourLabel } from "./labels";

/** Company settings of manual project pauses (ADR 0030). */
export function ProjectPauseSettingsSection({ company }: { company: Pick<Company, "id" | "projectPausePrefs"> }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const prefs = company.projectPausePrefs ?? defaultProjectPausePrefs();
  const save = useMutation({
    mutationFn: (next: ProjectPausePrefs) => companiesApi.update(company.id, { projectPausePrefs: next }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.companies.all }),
  });

  return (
    <div className="max-w-2xl space-y-4" data-testid="company-settings-project-pause-section">
      <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
        {t("microvac.projectPause.settings.title")}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="company-project-resume-behaviour">{t("microvac.projectPause.settings.resumeBehaviour")}</Label>
        <NativeSelect
          id="company-project-resume-behaviour"
          className="max-w-sm"
          value={prefs.resumeBehaviour}
          disabled={save.isPending}
          onChange={(event) => save.mutate({ ...prefs, resumeBehaviour: event.target.value as ProjectResumeBehaviour })}
        >
          {PROJECT_RESUME_BEHAVIOURS.map((value) => (
            <option key={value} value={value}>{resumeBehaviourLabel(value)}</option>
          ))}
        </NativeSelect>
        <p className="text-xs text-muted-foreground">{t("microvac.projectPause.settings.resumeBehaviourHint")}</p>
      </div>
      <ToggleField
        label={t("microvac.projectPause.settings.reactivateOnTaskDefault")}
        hint={t("microvac.projectPause.settings.reactivateOnTaskDefaultHint")}
        checked={prefs.reactivateOnTaskDefault}
        onChange={(checked) => save.mutate({ ...prefs, reactivateOnTaskDefault: checked })}
        toggleTestId="company-settings-project-reactivate-default"
      />
      {save.error ? <p role="alert" className="text-xs text-destructive">{describeError(save.error).body}</p> : null}
    </div>
  );
}
