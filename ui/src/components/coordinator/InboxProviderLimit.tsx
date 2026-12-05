import type { ReactNode } from "react";
import type { AttentionItem, AttentionProviderLimit } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/utils";
import { t as T } from "@/i18n";

function RetryStatus({ limit }: { limit: AttentionProviderLimit }) {
  if (limit.state === "needs_retry") return T("components.coordinator.InboxProviderLimit.needsRetry");
  if (limit.state === "retry_requested") return T("components.coordinator.InboxProviderLimit.retryRequested");
  return <>{T("components.coordinator.InboxProviderLimit.retryScheduled")}
    {limit.retryAt && <> for <time dateTime={limit.retryAt}>{formatDateTime(limit.retryAt)}</time></>}
  </>;
}

/** This disclosure has no dismissal or retry action. Both belong to the child cards. */
export function InboxLimitCards({ items, renderCard }: {
  items: readonly AttentionItem[];
  renderCard: (item: AttentionItem) => ReactNode;
}) {
  const chains = items.filter(item => item.providerLimit?.grouping === "retry_chain" && item.relatedIssue);
  const taskCount = new Set(chains.map(item => item.relatedIssue!.id)).size;
  if (taskCount < 2) return items.map(renderCard);
  const grouped = new Set(chains);
  return items.map(item => {
    if (!grouped.has(item)) return renderCard(item);
    if (item !== chains[0]) return null;
    return <details key="usage-limits" className="coordinator-decision-card">
      <summary className="cursor-pointer font-medium">{T("components.coordinator.InboxProviderLimit.taskcountTasksHitUsage", { taskCount })}</summary>
      <div className="mt-3 space-y-3">{chains.map(renderCard)}</div>
    </details>;
  });
}

export function InboxProviderLimit({ item, evidence }: { item: AttentionItem; evidence: readonly AttentionItem[] }) {
  const state = item.providerLimit!;
  if (state.grouping === "retry_chain" && item.relatedIssue) {
    const task = item.relatedIssue;
    return <div className="space-y-2">
      <h2><Link to={task.href!}>{task.identifier} {task.title}</Link></h2>
      <p className="text-sm"><RetryStatus limit={state} /></p>
      <p className="text-sm text-muted-foreground">{state.attempts} {state.attempts === 1 ? "attempt" : "attempts"} · {state.resetAt
        ? <>{T("components.coordinator.InboxProviderLimit.providerResetAt")} <time dateTime={state.resetAt}>{formatDateTime(state.resetAt)}</time></>
        : T("components.coordinator.InboxProviderLimit.resetTimeUnknown")}</p>
      <div className="flex flex-wrap items-center gap-3">
        {state.state === "needs_retry" && <Button size="sm" asChild><Link to={task.href!}>{T("components.coordinator.InboxProviderLimit.openTaskToRetry")}</Link></Button>}
        <Link to={`/agents/${state.agentId}/runs/${state.runId}`} className="text-sm underline">{T("components.coordinator.InboxProviderLimit.agentnameRunLog", { agentName: state.agentName })}</Link>
      </div>
    </div>;
  }
  const members = [item, ...evidence].filter(member => member.providerLimit && member.relatedIssue);
  const tasks = [...new Map(members.map(member => [member.relatedIssue!.id, member])).values()];
  const manual = tasks.filter(task => task.providerLimit!.state === "needs_retry");
  const title = manual.length
    ? T("components.coordinator.InboxProviderLimit.manualcountValueARetry", { manualCount: manual.length, value: manual.length === 1 ? T("lib.words.taskNeeds") : T("lib.words.tasksNeed") })
    : T("components.coordinator.InboxProviderLimit.taskscountValueByThe", { tasksCount: tasks.length, value: tasks.length === 1 ? T("lib.words.taskPaused") : T("lib.words.tasksPaused") });
  const taskLabel = (count: number) => count === 1 ? "task" : "tasks";
  const scheduled = tasks.filter(task => task.providerLimit!.state === "scheduled");
  const firstRetry = scheduled[0]?.providerLimit?.retryAt;
  const sharedRetryAt = firstRetry && scheduled.every(task => task.providerLimit!.retryAt === firstRetry) ? firstRetry : null;
  return <div className="space-y-3">
    <h2>{title}</h2>
    {state.resetAt && <p className="text-sm text-muted-foreground">{T("components.coordinator.InboxProviderLimit.providerResetAt")} <time dateTime={state.resetAt}>{formatDateTime(state.resetAt)}</time>.</p>}
    {scheduled.length > 0 && <p className="text-sm text-muted-foreground">{T("components.coordinator.InboxProviderLimit.retryScheduledForScheduledcount", { scheduledCount: scheduled.length })} {taskLabel(scheduled.length)}
      {sharedRetryAt && <> at <time dateTime={sharedRetryAt}>{formatDateTime(sharedRetryAt)}</time></>}.
    </p>}
    {!scheduled.length && !manual.length && <p className="text-sm text-muted-foreground">{T("components.coordinator.InboxProviderLimit.retryRequestedWaitingFor")}</p>}
    {manual.length > 0 && <p className="text-sm text-muted-foreground">{T("components.coordinator.InboxProviderLimit.openTheAffectedTask")}</p>}
    <details><summary className="cursor-pointer text-sm">{T("components.coordinator.InboxProviderLimit.viewTaskscount", { tasksCount: tasks.length })} {taskLabel(tasks.length)}</summary>
      <ul className="mt-2 space-y-2">{tasks.map(member => {
        const task = member.relatedIssue!;
        const limit = member.providerLimit!;
        return <li key={task.id} className="flex flex-wrap items-center gap-2 text-sm">
          <Link to={task.href!} className="underline">{task.identifier} {task.title}</Link>
          <span>{limit.agentName} · <RetryStatus limit={limit} /></span>
          <Link to={`/agents/${limit.agentId}/runs/${limit.runId}`} className="underline">{T("components.coordinator.InboxProviderLimit.runLog")}</Link>
        </li>;
      })}</ul>
    </details>
    {manual.length === 1 && <Button size="sm" asChild><Link to={manual[0]!.relatedIssue!.href!}>{T("components.coordinator.InboxProviderLimit.openTaskToRetry")}</Link></Button>}
  </div>;
}
