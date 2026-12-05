import { Compass } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";
import { useTaskModeLabel } from "./store";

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
