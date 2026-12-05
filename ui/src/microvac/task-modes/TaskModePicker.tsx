import type { TaskModeId, TaskModeListing } from "@paperclipai/shared";
import { Compass } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";
import { usePluginTaskModes, useTaskModeLabel } from "./store";

/**
 * Plugin modes in the new-task dialog (ADR 0018). Core modes stay in the
 * composer's Add menu; this row appears only when a plugin active for the
 * company registers modes. Choosing the selected mode again clears it.
 */
export function TaskModePicker({ companyId, value, onChange, disabled }: {
  companyId: string | null | undefined;
  value: TaskModeId | null;
  onChange: (mode: TaskModeListing | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const modes = usePluginTaskModes(companyId);
  if (modes.length === 0) return null;
  return (
    <div role="radiogroup" aria-label={t("microvac.taskModes.label")} data-testid="task-mode-picker"
      className="flex flex-wrap items-center gap-1.5 px-4 pb-2 text-xs">
      <span className="text-muted-foreground">{t("microvac.taskModes.mode")}</span>
      {modes.map((mode) => {
        const selected = mode.id === value;
        return (
          <button key={mode.id} type="button" role="radio" aria-checked={selected} disabled={disabled}
            title={mode.description ?? undefined} data-task-mode={mode.id}
            onClick={() => onChange(selected ? null : mode)}
            className={cn(
              "inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              selected
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground",
            )}>
            {mode.label}
          </button>
        );
      })}
    </div>
  );
}

/** The mode of a task whose mode comes from a plugin; core modes keep their own display. */
export function TaskModeBadge({ companyId, mode, className }: {
  companyId: string | null | undefined;
  mode: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = useTaskModeLabel(companyId, mode);
  return (
    <span data-task-mode={mode} title={t("microvac.taskModes.badgeTitle", { label })}
      className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/40 px-1.5 py-0.5 text-xs font-medium text-muted-foreground", className)}>
      <Compass className="size-3" aria-hidden />
      {label}
    </span>
  );
}
