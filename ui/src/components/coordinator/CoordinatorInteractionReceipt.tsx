import { t as T } from "@/i18n";
import { ArrowUpRight, Check, MessageSquare, X } from "lucide-react";
import type { IssueThreadInteraction } from "@/lib/issue-thread-interactions";
import { Link } from "@/lib/router";
import { CoordinatorRelativeTime } from "./CoordinatorRelativeTime";
import { decisionReceiptHref } from "@/lib/decision-receipt-navigation";
import { secretRequestOutcome } from "@/microvac/secret-requests/SecretRequestCard";

/** Compact notification; the original request and its full result stay in the task. */
export function CoordinatorInteractionReceipt({ interaction }: { interaction: IssueThreadInteraction }) {
  const target = "target" in interaction.payload ? interaction.payload.target : null;
  const accepted = interaction.status === "accepted";
  const answered = interaction.status === "answered";
  // Microvac (ADR 0019): a secret request says what happened to the secret.
  const label = interaction.kind === "request_secret" ? secretRequestOutcome(interaction) : answered ? T("components.coordinator.CoordinatorInteractionReceipt.answersRecorded") : accepted ? T("components.coordinator.CoordinatorInteractionReceipt.approved") : interaction.status === "rejected" ? T("components.coordinator.CoordinatorInteractionReceipt.changesRequested") : interaction.status.replaceAll("_", " ");
  const Icon = answered ? MessageSquare : accepted ? Check : X;
  const answerAnchor = `comment-interaction-response:${interaction.id}`;
  const href = answered ? `#${answerAnchor}` : decisionReceiptHref({ issueHref: `/issues/${interaction.issueId}`, interactionId: interaction.id, target });
  return <Link to={href} disableIssueQuicklook onClick={answered ? (event) => {
    const answer = document.getElementById(answerAnchor);
    if (answer) {
      event.preventDefault();
      answer.scrollIntoView({ block: "start", behavior: "auto" });
    }
  } : undefined} className="coordinator-decision-receipt" data-testid="coordinator-decision-receipt">
    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{label}{target?.type === "issue_document" && target.revisionNumber ? ` · v${target.revisionNumber}` : ""}</span>
      <span className="block truncate text-xs text-muted-foreground">{interaction.title ?? target?.label ?? T("components.coordinator.CoordinatorInteractionReceipt.viewDecisionInTask")}</span>
    </span>
    {interaction.resolvedAt ? <CoordinatorRelativeTime value={interaction.resolvedAt} className="shrink-0 text-xs text-muted-foreground" /> : null}
    <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </Link>;
}
