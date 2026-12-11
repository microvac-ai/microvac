import type { Project } from "@paperclipai/shared";
import { useTranslation } from "@/i18n";
import { Checkbox } from "@/components/ui/checkbox";
import { isManuallyPaused } from "./state";

/**
 * « Reactivate the project » next to a task's project picker (ADR 0030).
 * Renders only for a manually paused project; the caller sends
 * `reactivateProject: checked` with the create or the assignment.
 */
export function ReactivateProjectToggle({
  project,
  checked,
  onChange,
  disabled,
}: {
  project: Pick<Project, "name" | "pausedAt" | "pauseReason" | "resumeAt" | "pauseNote"> | null | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (!project || !isManuallyPaused(project)) return null;
  return (
    <label
      className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent"
      title={t("microvac.projectPause.reactivateProjectHint", { name: project.name })}
      data-slot="new-issue-compact-control"
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
        aria-label={t("microvac.projectPause.reactivateProject")}
      />
      <span className="truncate">{t("microvac.projectPause.reactivateProject")}</span>
    </label>
  );
}
