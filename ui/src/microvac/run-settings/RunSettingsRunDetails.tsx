import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";

/** The model and effort a run handed to its adapter (`paperclipRunSettings`). */
export function RunSettingsRunDetails({ context }: { context: Record<string, unknown> | null }) {
  const { t } = useTranslation();
  const trace = context?.paperclipRunSettings as { model?: unknown; effort?: unknown } | undefined;
  const model = typeof trace?.model === "string" ? trace.model : null;
  const effort = typeof trace?.effort === "string" ? trace.effort : null;
  if (!model && !effort) return null;
  return (
    <div className="rounded-lg border p-4 text-sm space-y-1" data-testid="run-settings-run-details">
      <p className="font-medium">{t("microvac.runSettings.title")}</p>
      <p className={cn(ANALYTICS_MASK_CLASS)}>
        {[model ? t("microvac.runSettings.model", { model }) : t("microvac.runSettings.defaultModel"), effort ? t("microvac.runSettings.effort", { effort }) : null].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}
