import type { IssueBlockReason } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Badge } from "@/components/ui/badge";
import { PropertyRow } from "@/components/issue-properties/primitives";
import { t, useTranslation } from "@/i18n";
import { formatDate } from "@/lib/utils";

/** Labels of the default block reasons; a plugin's reason shows the label it registered. */
export function blockReasonLabel(reasonId: string, fallback?: string): string {
  switch (reasonId) {
    case "awaiting_human_answer": return t("microvac.blockReasons.awaitingHumanAnswer");
    case "agent_failed": return t("microvac.blockReasons.agentFailed");
    case "blocked_by_child": return t("microvac.blockReasons.blockedByChild");
    case "vault_sealed": return t("microvac.blockReasons.vaultSealed");
    case "blocked_by_paused_project": return t("microvac.blockReasons.blockedByPausedProject");
    default: return fallback ?? reasonId;
  }
}

/** One-line explanation of a block reason, for a tooltip or a property row. */
export function blockReasonDescription(reason: IssueBlockReason): string {
  const detail = reason.detail;
  const parts = [blockReasonLabel(reason.id, reason.label)];
  if (detail?.reasonId) {
    const where = detail.identifier ?? detail.title;
    parts.push(where ? `${where}: ${blockReasonLabel(detail.reasonId).toLowerCase()}` : blockReasonLabel(detail.reasonId).toLowerCase());
  }
  if (reason.id === "blocked_by_paused_project" && detail?.projectName) {
    // ADR 0030: name the project and when it comes back, in the viewer's language.
    const where = detail.identifier ? `${detail.identifier} · ${detail.projectName}` : detail.projectName;
    parts.push(detail.resumeAt
      ? `${where}: ${t("microvac.projectPause.badgeSnoozed", { date: formatDate(detail.resumeAt) })}`
      : `${where}: ${t("microvac.projectPause.badgePaused")}`);
  } else if (detail?.text) parts.push(detail.text);
  return parts.join(" — ");
}

/** Compact badge for task rows; renders nothing for an issue without a block reason. */
export function BlockReasonBadge({ reason }: { reason?: IssueBlockReason | null }) {
  if (!reason) return null;
  return (
    <Badge
      variant="outline"
      data-slot="task-row-block-reason"
      data-block-reason={reason.id}
      title={blockReasonDescription(reason)}
      className="text-muted-foreground"
    >
      {blockReasonLabel(reason.id, reason.label)}
    </Badge>
  );
}

/** Property row of the task panel: the reason and, when the cause sits on a subtask, a link to it. */
export function BlockReasonPropertyRow({ reason }: { reason?: IssueBlockReason | null }) {
  const { t } = useTranslation();
  if (!reason) return null;
  const target = reason.detail?.issueId ? (reason.detail.identifier ?? reason.detail.issueId) : null;
  return (
    <PropertyRow label={t("microvac.blockReasons.waitingOn")}>
      <span className="flex min-w-0 items-center gap-2 text-sm" data-block-reason={reason.id}>
        <span className="truncate" title={blockReasonDescription(reason)}>
          {blockReasonLabel(reason.id, reason.label)}
        </span>
        {target ? (
          <Link to={`/issues/${target}`} className="shrink-0 font-mono text-xs text-muted-foreground hover:underline">
            {reason.detail?.identifier ?? t("microvac.blockReasons.subtask")}
          </Link>
        ) : null}
      </span>
    </PropertyRow>
  );
}
