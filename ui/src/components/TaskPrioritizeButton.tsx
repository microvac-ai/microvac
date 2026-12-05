import { ArrowUpToLine } from "lucide-react";
import { cn } from "../lib/utils";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { IssuePriority } from "@paperclipai/shared";
import { t as T } from "@/i18n";

interface TaskPrioritizeButtonProps {
  /** Current priority of the task. "critical" renders the button as active. */
  priority: IssuePriority;
  /** True while a priority mutation for this task is in flight. */
  pending?: boolean;
  /** Called with the next desired priority when the user clicks the button. */
  onToggle: (nextPriority: IssuePriority) => void;
  className?: string;
}

/**
 * One-click "jump the agent run queue" action (MON-1155).
 *
 * This is deliberately NOT gated behind SHOW_TASK_PRIORITY_UI: that flag hides
 * the full multi-level priority control (critical/high/medium/low dropdown)
 * that was removed per PAP-411 to cut UI noise. This button is a single
 * binary action — prioritize or not — not a revival of that control, so it
 * stays visible even while the flag is off.
 *
 * Toggling sets the issue's `priority` to "critical" (jumps to the front of
 * the agent run dispatch queue — see server/src/services/heartbeat/queued-run-line.ts)
 * or back to the "medium" default.
 */
export function TaskPrioritizeButton({
  priority,
  pending,
  onToggle,
  className,
}: TaskPrioritizeButtonProps) {
  const isPrioritized = priority === "critical";
  const label = isPrioritized ? T("components.TaskPrioritizeButton.prioritized") : T("components.TaskPrioritizeButton.prioritize");
  const description = isPrioritized
    ? T("components.TaskPrioritizeButton.thisTaskJumpsAhead")
    : T("components.TaskPrioritizeButton.jumpThisTaskAhead");

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant={isPrioritized ? "secondary" : "outline"}
            size="sm"
            data-testid="task-prioritize-button"
            aria-pressed={isPrioritized}
            disabled={pending}
            className={cn(
              "h-6 gap-1 px-2 text-(length:--text-nano)",
              isPrioritized && "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
              className,
            )}
            onClick={() => onToggle(isPrioritized ? "medium" : "critical")}
          >
            <ArrowUpToLine className="h-3 w-3" aria-hidden />
            {label}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{description}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
