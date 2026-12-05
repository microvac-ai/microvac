import { t as T } from "@/i18n";
import { Clock3 } from "lucide-react";
import type { CaseDetail, CaseHandoffView } from "@/api/cases";
import { AgentIdentity } from "@/components/AgentIdentity";
import type { AvatarAgent } from "@/components/AgentAvatar";
import { IssueReferencePill } from "@/components/IssueReferencePill";
import { IssueStatusBadge } from "@/components/StatusBadge";
import { PropertyRow } from "@/components/issue-properties/primitives";
import { taskStatusIconProps } from "@/lib/task-status-presentation";

export type CaseAgentMap = ReadonlyMap<string, AvatarAgent & { status?: string }>;

export function CaseWorkSummary({ caseData, pendingHandoff, agents }: {
  caseData: CaseDetail;
  pendingHandoff?: CaseHandoffView | null;
  agents?: CaseAgentMap;
}) {
  const task = caseData.workIssue;
  const pending = pendingHandoff === undefined ? caseData.pendingHandoff : pendingHandoff;
  const assignee = task?.assigneeAgentId ? agents?.get(task.assigneeAgentId) ?? {
    id: task.assigneeAgentId,
    name: task.assigneeAgentName ?? "Agent",
  } : null;
  const from = pending?.fromAgentId ? agents?.get(pending.fromAgentId)?.name ?? pending.fromAgentName ?? "the previous agent" : "the previous agent";
  const to = pending ? (pending.toAgentId ? agents?.get(pending.toAgentId)?.name : null) ?? pending.toAgentName ?? "the receiving agent" : null;
  const destination = pending?.toAgentId ? agents?.get(pending.toAgentId) : null;
  const waiting = pending?.destinationKind === "done" ? T("components.cases.CaseWorkSummary.caseWillCloseWhen") : pending?.lastError
    ?? (pending?.state === "awaiting_release" ? T("components.cases.CaseWorkSummary.waitingForFromTo", { from })
      : destination?.status === "paused" ? T("components.cases.CaseWorkSummary.toIsPaused", { to }) : T("components.cases.CaseWorkSummary.waitingForToTo", { to }));

  return <section className="space-y-3" aria-label={T("components.cases.CaseWorkSummary.caseWork")}>
    <h2 className="text-sm font-semibold">{T("components.cases.CaseWorkSummary.work")}</h2>
    {caseData.workIssueId ? <div className="space-y-3">
      {task ? <div>
        <PropertyRow label={T("components.cases.CaseWorkSummary.task")}><IssueReferencePill issue={task} className="min-h-11 md:min-h-0" /></PropertyRow>
        <PropertyRow label={T("components.cases.CaseWorkSummary.workflow")}><span className="text-sm">{caseData.workflow?.name ?? T("components.cases.CaseWorkSummary.caseInstructions")}</span></PropertyRow>
        {caseData.phase && <PropertyRow label={T("components.cases.CaseWorkSummary.phase")}><span className="text-sm">{caseData.phase}</span></PropertyRow>}
        <PropertyRow label={T("components.cases.CaseWorkSummary.agent")}>{assignee ? <AgentIdentity agent={assignee} size="xs" /> : <span className="text-sm text-muted-foreground">{T("components.cases.CaseWorkSummary.unassigned")}</span>}</PropertyRow>
        <PropertyRow label={T("components.cases.CaseWorkSummary.taskStatus")}><IssueStatusBadge {...taskStatusIconProps(task)} /></PropertyRow>
      </div> : <p className="text-sm text-muted-foreground">{T("components.cases.CaseWorkSummary.thePrimaryTaskIs")}</p>}
      {pending && pending.state !== "delivered" && pending.state !== "completed" && pending.state !== "cancelled" && <div className="flex items-start gap-2 text-sm">
        <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 space-y-1">
          {pending.state === "awaiting_release" && <p>{T("components.cases.CaseWorkSummary.next")} {pending.workflowTransition?.to.name ?? T("components.cases.CaseWorkSummary.caseInstructions")} · {pending.phase}</p>}
          <p className="text-xs leading-relaxed text-muted-foreground">{waiting}</p>
        </div>
      </div>}
    </div> : <p className="text-sm text-muted-foreground">{T("components.cases.CaseWorkSummary.noTaskLinked")}</p>}
  </section>;
}
