import { Check, ChevronDown, Compass } from "lucide-react";
import type { TaskModeId } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isIssueWorkMode, workModeMetaFor, workModeMetaList } from "@/lib/work-mode-meta";
import { usePluginTaskModes } from "./store";

/** Visual tone for every plugin mode: distinct from the three core tones. */
const PLUGIN_TONE = {
  chip: "border-violet-500/60 bg-violet-500/15 text-violet-800 hover:bg-violet-500/25 dark:border-violet-500/50 dark:bg-violet-500/15 dark:text-violet-200 dark:hover:bg-violet-500/25",
  menuItem: "text-violet-700 dark:text-violet-300",
};

/**
 * Single mode selector of the new-task dialog (ADR 0018, MON-1236): one
 * dropdown, top-left of the task's context bar, listing the core modes
 * (Auto, Plan, Ask) and the modes of the plugins active for the company, each
 * as a colored option. Replaces the separate plugin-mode row and the core
 * Plan/Ask entries that used to live inside the attachment "+" menu.
 */
export function TaskModeSelector({ companyId, value, onChange, disabled, className }: {
  companyId: string | null | undefined;
  value: TaskModeId;
  onChange: (mode: TaskModeId) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const pluginModes = usePluginTaskModes(companyId);
  const coreModes = workModeMetaList();
  const activePlugin = pluginModes.find((mode) => mode.id === value);
  const activeCore = isIssueWorkMode(value) ? workModeMetaFor(value) : null;
  const label = activePlugin?.label ?? activeCore?.label ?? value;
  const ActiveIcon = activeCore?.icon ?? Compass;
  const chipClasses = activePlugin ? PLUGIN_TONE.chip : (activeCore?.classes.chip ?? "");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          data-testid="task-mode-selector"
          aria-label={t("microvac.taskModes.label")}
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            chipClasses,
            className,
          )}
        >
          <ActiveIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="max-w-32 truncate">{label}</span>
          <ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} data-testid="task-mode-selector-menu" className="w-64 rounded-xl p-1.5 shadow-sm">
        {coreModes.map((mode) => (
          <DropdownMenuItem key={mode.value} data-testid={`task-mode-option-${mode.value}`} onSelect={() => onChange(mode.value)}>
            <mode.icon className={cn("size-4 shrink-0", mode.classes.menuItem)} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{mode.label}</span>
            {value === mode.value ? <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
          </DropdownMenuItem>
        ))}
        {pluginModes.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            {pluginModes.map((mode) => (
              <DropdownMenuItem
                key={mode.id}
                data-testid={`task-mode-option-${mode.id}`}
                title={mode.description ?? undefined}
                onSelect={() => onChange(mode.id)}
              >
                <Compass className={cn("size-4 shrink-0", PLUGIN_TONE.menuItem)} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{mode.label}</span>
                {value === mode.id ? <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
