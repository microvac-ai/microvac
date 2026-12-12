import { t as T } from "@/i18n";
import type { ExecutionAgentQueue } from "@paperclipai/shared";
import { Hourglass } from "lucide-react";
import { Link } from "@/lib/router";
import { agentQueueConfigureHref, agentQueueWaitParts, secondaryRunRefusalText } from "@/lib/agent-queue-wait";
import { cn } from "@/lib/utils";

/**
 * A run that waits for one of its agent's concurrency slots:
 * "Waiting for Codie · 20 slots max · 41 of 295 in line · Configure".
 * It is a quiet system wait, not work in progress: no spinner, no elapsed timer.
 * When the agent opted into secondary runs (MON-1562) but still cannot borrow
 * a slot, a second muted line explains why (MON-1600).
 */
export function AgentQueueWait({
  queue,
  showConfigure = true,
  className,
}: {
  queue: ExecutionAgentQueue;
  showConfigure?: boolean;
  className?: string;
}) {
  const [waiting, limit, line] = agentQueueWaitParts(queue);
  const secondaryReason = secondaryRunRefusalText(queue);
  return (
    <span className={cn("flex min-w-0 flex-col gap-0.5", className)} data-testid="agent-queue-wait">
      <span
        className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          <Hourglass className="size-3.5" aria-hidden="true" />
        </span>
        <span className="font-medium text-foreground/80">{waiting}</span>
        <span aria-hidden="true">·</span>
        <span>{limit}</span>
        <span aria-hidden="true">·</span>
        <span>{line}</span>
        {showConfigure ? (
          <>
            <span aria-hidden="true">·</span>
            <Link
              to={agentQueueConfigureHref(queue)}
              className="text-foreground/80 underline-offset-2 hover:text-foreground hover:underline"
              aria-label={T("components.AgentQueueWait.configureAgentnameSConcurrent", { agentName: queue.agentName })}
            >
              {T("components.AgentQueueWait.configure")}
            </Link>
          </>
        ) : null}
      </span>
      {secondaryReason ? (
        <span className="pl-5 text-xs text-muted-foreground/80" data-testid="agent-queue-wait-secondary-refusal">
          {secondaryReason}
        </span>
      ) : null}
    </span>
  );
}

/** List-row form: one muted word, the full sentence on hover. */
export function AgentQueueWaitChip({ queue }: { queue: ExecutionAgentQueue | null }) {
  const title = queue ? agentQueueWaitParts(queue).join(" · ") : T("components.AgentQueueWait.waitingToStart");
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      title={title}
      aria-label={title}
      data-testid="agent-queue-wait-chip"
    >
      <Hourglass className="size-3" aria-hidden="true" />
      {T("components.AgentQueueWait.waiting")}
    </span>
  );
}
