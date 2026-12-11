import { t as T } from "@/i18n";
import type { IssueBlockerAttention } from "@paperclipai/shared";

/**
 * Everything a task status surface needs to pick its glyph and label. Every
 * view (sidebar rows, task header, properties, status picker, lists, inbox,
 * pills, search) resolves through {@link resolveTaskStatusPresentation}, so one
 * underlying state always renders the same icon and label (BUG-07).
 */
export interface TaskStatusPresentationInput {
  status: string;
  /** Server-derived presentation; mutations still use the canonical status. */
  displayStatus?: string | null;
  externalConversationState?: "active" | "waiting" | null;
  blockerAttention?: IssueBlockerAttention | null;
}

export interface TaskStatusPresentation {
  /** Key into the unified StatusGlyph icon/colour tables. */
  glyphStatus: string;
  /** Short visible label ("Blocked", "Idle", "Monitoring", …). */
  label: string;
  /** Full accessible/tooltip copy, including the blocked reason. */
  ariaLabel: string;
}

export function taskStatusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function blockedAttentionLabel(blockerAttention: IssueBlockerAttention | null | undefined) {
  if (!blockerAttention || blockerAttention.state === "none") return "Blocked";

  if (blockerAttention.reason === "active_child") {
    const count = blockerAttention.coveredBlockerCount;
    if (count === 1 && blockerAttention.sampleBlockerIdentifier) {
      return T("lib.taskStatusPresentation.blockedWaitingOnActive", { sampleBlockerIdentifier: blockerAttention.sampleBlockerIdentifier });
    }
    if (count === 1) return T("lib.taskStatusPresentation.blockedWaitingOn1");
    return T("lib.taskStatusPresentation.blockedWaitingOnCount", { count });
  }

  if (blockerAttention.reason === "active_dependency") {
    const count = blockerAttention.coveredBlockerCount;
    if (count === 1 && blockerAttention.sampleBlockerIdentifier) {
      return T("lib.taskStatusPresentation.blockedCoveredByActive", { sampleBlockerIdentifier: blockerAttention.sampleBlockerIdentifier });
    }
    if (count === 1) return T("lib.taskStatusPresentation.blockedCoveredBy1");
    return T("lib.taskStatusPresentation.blockedCoveredByCount", { count });
  }

  if (blockerAttention.reason === "stalled_review") {
    const count = blockerAttention.stalledBlockerCount;
    const leaf = blockerAttention.sampleStalledBlockerIdentifier ?? blockerAttention.sampleBlockerIdentifier;
    if (count === 1 && leaf) return T("lib.taskStatusPresentation.blockedReviewStalledOn", { leaf });
    if (count === 1) return T("lib.taskStatusPresentation.blockedReviewStalledWith");
    return T("lib.taskStatusPresentation.blockedCountReviewsStalled", { count });
  }

  if (blockerAttention.reason === "attention_required") {
    const count = blockerAttention.attentionBlockerCount || blockerAttention.unresolvedBlockerCount;
    const attentionCopy = `${count} ${count === 1 ? "blocker needs" : "blockers need"} attention`;
    const coveredCount = blockerAttention.coveredBlockerCount;
    if (coveredCount > 0) {
      return T("lib.taskStatusPresentation.blockedAttentioncopyCoveredcountCovered", { attentionCopy, coveredCount });
    }
    return T("lib.taskStatusPresentation.blockedAttentioncopy", { attentionCopy });
  }

  return "Blocked";
}

/**
 * The one state → glyph/label mapping:
 * - in_review whose external conversation is waiting → "Idle"
 * - in_progress presented as monitoring → "Monitoring" (clock)
 * - blocked and covered by active work → the blue "in queue" glyph, with the
 *   blocked reason on the accessible label
 */
export function resolveTaskStatusPresentation(input: TaskStatusPresentationInput): TaskStatusPresentation {
  const { status, displayStatus, externalConversationState, blockerAttention } = input;
  // A saved/optimistic transition must win over the previous read projection.
  const projectedStatus = status === "in_progress" ? (displayStatus ?? status) : status;
  const visibleStatus = projectedStatus === "in_review" && externalConversationState === "waiting"
    ? "idle"
    : projectedStatus;
  const isCoveredBlocked = projectedStatus === "blocked" && blockerAttention?.state === "covered";
  return {
    glyphStatus: isCoveredBlocked ? "in_queue" : visibleStatus,
    label: taskStatusLabel(visibleStatus),
    ariaLabel: projectedStatus === "blocked" ? blockedAttentionLabel(blockerAttention) : taskStatusLabel(visibleStatus),
  };
}

type TaskStatusSource = {
  status: string;
  displayStatus?: string | null;
  externalConversationState?: "active" | "waiting" | null;
  blockerAttention?: IssueBlockerAttention | null;
  executionRunId?: string | null;
  monitorNextCheckAt?: Date | string | null;
  monitorStatus?: string | null;
  executionState?: { monitor?: { status?: string | null } | null } | null;
};

export function scheduledTaskCheckAt(task: TaskStatusSource): Date | string | null {
  if (task.status !== "in_progress" || task.executionRunId || !task.monitorNextCheckAt) return null;
  const monitorStatus = task.executionState?.monitor?.status ?? task.monitorStatus;
  if (monitorStatus && monitorStatus !== "scheduled") return null;
  return Number.isNaN(new Date(task.monitorNextCheckAt).getTime()) ? null : task.monitorNextCheckAt;
}

/**
 * Pick every status-presentation field from a task record so a view cannot
 * silently drop one (e.g. `blockerAttention`) and render a different glyph
 * than the task pane. Spread into `<StatusIcon {...taskStatusIconProps(task)} />`.
 */
export function taskStatusIconProps(task: TaskStatusSource): TaskStatusPresentationInput {
  let displayStatus = task.displayStatus ?? null;
  if (task.status === "in_progress" && task.executionRunId !== undefined) {
    if (task.executionRunId) displayStatus = "in_progress";
    else if (scheduledTaskCheckAt(task)) displayStatus = "monitoring";
    else if (!displayStatus || displayStatus === "in_progress" || displayStatus === "monitoring") displayStatus = "todo";
  }
  return {
    status: task.status,
    displayStatus,
    externalConversationState: task.externalConversationState ?? null,
    blockerAttention: task.blockerAttention ?? null,
  };
}
