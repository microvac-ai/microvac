import { googleWorkspaceToolTitle, type Agent } from "@paperclipai/shared";
import type { CompanyUserProfile } from "./company-members";
import { formatReviewPolicyValue } from "./review-policy";
import { t as T } from "@/i18n";

type ActivityDetails = Record<string, unknown> | null | undefined;

type ActivityParticipant = {
  type: "agent" | "user";
  agentId?: string | null;
  userId?: string | null;
};

type ActivityIssueReference = {
  id?: string | null;
  identifier?: string | null;
  title?: string | null;
};

interface ActivityFormatOptions {
  agentMap?: Map<string, Agent>;
  userProfileMap?: Map<string, CompanyUserProfile>;
  currentUserId?: string | null;
}

const ACTIVITY_ROW_VERBS: Record<string, string> = {
  get "case.created"() { return T("lib.activityFormat.created"); },
  get "case.updated"() { return T("lib.activityFormat.updated"); },
  get "case.fields_changed"() { return T("lib.activityFormat.updatedDetailsOn"); },
  get "case.status_changed"() { return T("lib.activityFormat.changedStatusOn"); },
  get "case.issue_linked"() { return T("lib.activityFormat.linkedATaskTo"); },
  get "case.issue_unlinked"() { return T("lib.activityFormat.unlinkedATaskFrom"); },
  get "case.child_linked"() { return T("lib.activityFormat.linkedAChildTo"); },
  get "case.attachment_added"() { return T("lib.activityFormat.attachedAFileTo"); },
  get "case.label_added"() { return T("lib.activityFormat.addedALabelTo"); },
  get "case.label_removed"() { return T("lib.activityFormat.removedALabelFrom"); },
  get "case.document_revised"() { return T("lib.activityFormat.updatedADocumentOn"); },
  get "case.handoff_requested"() { return T("lib.activityFormat.requestedAHandoffFor"); },
  get "case.handoff_applied"() { return T("lib.activityFormat.handedOff"); },
  get "case.handoff_delivered"() { return T("lib.activityFormat.deliveredAHandoffFor"); },
  get "case.handoff_retry_requested"() { return T("lib.activityFormat.retriedAHandoffFor"); },
  get "case.handoff_cancelled"() { return T("lib.activityFormat.cancelledAHandoffFor"); },
  get "case.handoff_completed"() { return T("lib.activityFormat.completed"); },
  get "issue.created"() { return T("lib.activityFormat.created"); },
  get "issue.updated"() { return T("lib.activityFormat.updated"); },
  get "issue.read_marked"() { return T("lib.activityFormat.read"); },
  get "issue.read_unmarked"() { return T("lib.activityFormat.markedUnread"); },
  get "issue.checked_out"() { return T("lib.activityFormat.checkedOut"); },
  get "issue.released"() { return T("lib.activityFormat.released"); },
  get "issue.comment_added"() { return T("lib.activityFormat.commentedOn"); },
  get "issue.comment_cancelled"() { return T("lib.activityFormat.cancelledAQueuedComment"); },
  get "issue.queued_comment_edited"() { return T("lib.activityFormat.editedAQueuedComment"); },
  get "issue.queued_comments_reordered"() { return T("lib.activityFormat.reorderedQueuedCommentsOn"); },
  get "issue.queued_comment_discarded"() { return T("lib.activityFormat.discardedAQueuedComment"); },
  get "issue.comment_deleted"() { return T("lib.activityFormat.deletedACommentOn"); },
  get "issue.attachment_added"() { return T("lib.activityFormat.attachedFileTo"); },
  get "issue.attachment_removed"() { return T("lib.activityFormat.removedAttachmentFrom"); },
  get "issue.document_created"() { return T("lib.activityFormat.createdDocumentFor"); },
  get "issue.document_updated"() { return T("lib.activityFormat.updatedDocumentOn"); },
  get "issue.document_locked"() { return T("lib.activityFormat.lockedDocumentOn"); },
  get "issue.document_unlocked"() { return T("lib.activityFormat.unlockedDocumentOn"); },
  get "issue.document_deleted"() { return T("lib.activityFormat.deletedDocumentFrom"); },
  get "issue.monitor_scheduled"() { return T("lib.activityFormat.scheduledMonitorOn"); },
  get "issue.monitor_triggered"() { return T("lib.activityFormat.triggeredMonitorFor"); },
  get "issue.monitor_cleared"() { return T("lib.activityFormat.clearedMonitorOn"); },
  get "issue.monitor_skipped"() { return T("lib.activityFormat.skippedMonitorFor"); },
  get "issue.monitor_exhausted"() { return T("lib.activityFormat.exhaustedMonitorOn"); },
  get "issue.monitor_recovery_wake_queued"() { return T("lib.activityFormat.queuedMonitorRecoveryFor"); },
  get "issue.monitor_recovery_issue_created"() { return T("lib.activityFormat.createdMonitorRecoveryFor"); },
  get "issue.monitor_escalated_to_board"() { return T("lib.activityFormat.escalatedMonitorFor"); },
  get "issue.commented"() { return T("lib.activityFormat.commentedOn"); },
  get "issue.deleted"() { return T("lib.activityFormat.deleted"); },
  get "issue.successful_run_handoff_required"() { return T("lib.activityFormat.flaggedMissingNextStep"); },
  get "issue.successful_run_handoff_resolved"() { return T("lib.activityFormat.recordedNextStepChosen"); },
  get "issue.successful_run_handoff_escalated"() { return T("lib.activityFormat.escalatedMissingNextStep"); },
  get "issue.accepted_plan_decomposition_updated"() { return T("lib.activityFormat.updatedAcceptedPlanDecomposition"); },
  get "issue.recovery_action_opened"() { return T("lib.activityFormat.openedARecoveryAction"); },
  get "issue.workspace_recovered"() { return T("lib.activityFormat.recoveredSavedWorkFor"); },
  get "issue.retry_continued_from_saved_work"() { return T("lib.activityFormat.continuedFromSavedWork"); },
  get "issue.workspace_recovery_requested"() { return T("lib.activityFormat.requestedWorkspaceRecoveryFor"); },
  get "issue.previous_run_files_waiting"() { return T("lib.activityFormat.isStillWorkingTo"); },
  get "issue.previous_run_files_lost"() { return T("lib.activityFormat.continuedFromTheLast"); },
  get "issue.recovery_action_resolved"() { return T("lib.activityFormat.resolvedTheRecoveryAction"); },
  get "issue.recovery_action_escalated"() { return T("lib.activityFormat.escalatedTheRecoveryAction"); },
  get "agent.created"() { return T("lib.activityFormat.created"); },
  get "agent.updated"() { return T("lib.activityFormat.updated"); },
  get "agent.paused"() { return T("lib.activityFormat.paused"); },
  get "agent.resumed"() { return T("lib.activityFormat.resumed"); },
  get "agent.error_cleared"() { return T("lib.activityFormat.clearedErrorOn"); },
  get "agent.terminated"() { return T("lib.activityFormat.terminated"); },
  get "agent.key_created"() { return T("lib.activityFormat.createdApiKeyFor"); },
  get "agent.budget_updated"() { return T("lib.activityFormat.updatedBudgetFor"); },
  get "agent.runtime_session_reset"() { return T("lib.activityFormat.resetSessionFor"); },
  get "heartbeat.invoked"() { return T("lib.activityFormat.invokedHeartbeatFor"); },
  get "heartbeat.cancelled"() { return T("lib.activityFormat.cancelledHeartbeatFor"); },
  get "heartbeat.output_stale_source_resolved"() { return T("lib.activityFormat.systemFoldedStaleRun"); },
  get "heartbeat.output_stale_recovery_recursion_refused"() { return T("lib.activityFormat.refusedRecoveryOnRecovery"); },
  get "approval.created"() { return T("lib.activityFormat.requestedApproval"); },
  get "approval.approved"() { return T("lib.activityFormat.approved"); },
  get "approval.rejected"() { return T("lib.activityFormat.rejected"); },
  // Interaction outcomes (PAP-16506). An agent may now resolve one — including a
  // review of its own work — so these must read as outcomes in the feed instead
  // of falling through to the raw "issue thread interaction accepted" action id.
  // `details.interactionKind` sharpens the wording; see INTERACTION_OUTCOME_LABELS.
  get "issue.thread_interaction_created"() { return T("lib.activityFormat.askedForADecision"); },
  get "issue.thread_interaction_accepted"() { return T("lib.activityFormat.acceptedTheRequestOn"); },
  get "issue.thread_interaction_rejected"() { return T("lib.activityFormat.rejectedTheRequestOn"); },
  get "issue.thread_interaction_answered"() { return T("lib.activityFormat.answeredTheRequestOn"); },
  get "issue.thread_interaction_withdrawn"() { return T("lib.activityFormat.withdrewTheRequestOn"); },
  get "issue.thread_interaction_cancelled"() { return T("lib.activityFormat.cancelledTheRequestOn"); },
  get "issue.thread_interaction_skipped"() { return T("lib.activityFormat.skippedTheRequestOn"); },
  get "issue.thread_interaction_dismissed"() { return T("lib.activityFormat.deferredTheRequestOn"); },
  get "issue.thread_interaction_expired"() { return T("lib.activityFormat.expiredTheRequestOn"); },
  get "issue.thread_interaction_item_verdicts_submitted"() { return T("lib.activityFormat.submittedVerdictsOn"); },
  get "issue.stalled_review_decided"() { return T("lib.activityFormat.recordedAReviewVerdict"); },
  get "project.created"() { return T("lib.activityFormat.created"); },
  get "project.updated"() { return T("lib.activityFormat.updated"); },
  get "project.deleted"() { return T("lib.activityFormat.deleted"); },
  get "goal.created"() { return T("lib.activityFormat.created"); },
  get "goal.updated"() { return T("lib.activityFormat.updated"); },
  get "goal.deleted"() { return T("lib.activityFormat.deleted"); },
  get "cost.reported"() { return T("lib.activityFormat.reportedCostFor"); },
  get "cost.recorded"() { return T("lib.activityFormat.recordedCostFor"); },
  get "company.created"() { return T("lib.activityFormat.createdOrganization"); },
  get "company.updated"() { return T("lib.activityFormat.updatedOrganization"); },
  get "company.archived"() { return T("lib.activityFormat.archived"); },
  get "company.reactivated"() { return T("lib.activityFormat.reactivated"); },
  get "company.budget_updated"() { return T("lib.activityFormat.updatedBudgetFor"); },
  get "audit.exported"() { return T("lib.activityFormat.exportedTheAgentAudit"); },
  get "tool_app.connected"() { return T("lib.activityFormat.connected"); },
  get "tool_app.oauth_connected"() { return T("lib.activityFormat.connectedCredentialsFor"); },
  get "tool_app.oauth_failed"() { return T("lib.activityFormat.failedToConnectCredentials"); },
  get "tool_app.oauth_access_finalized"() { return T("lib.activityFormat.finishedCredentialAccessFor"); },
  get "tool_app.finished"() { return T("lib.activityFormat.finishedSetupFor"); },
  get "tool_app.reconnected"() { return T("lib.activityFormat.reconnected"); },
  get "tool_application.archived"() { return T("lib.activityFormat.removed"); },
  get "tool_connection.created"() { return T("lib.activityFormat.created"); },
  get "tool_connection.updated"() { return T("lib.activityFormat.updated"); },
  get "tool_connection.archived"() { return T("lib.activityFormat.removed"); },
  get "tool_connection.sign_in_cancelled"() { return T("lib.activityFormat.cancelledSignInFor"); },
  get "tool_connection.catalog_refresh"() { return T("lib.activityFormat.refreshedActionsFor"); },
  get "tool_connection.installs_synced"() { return T("lib.activityFormat.changedAgentInstallsFor"); },
  get "tool_connection.install_access_extended"() { return T("lib.activityFormat.extendedAgentAccessFor"); },
  get "tool_connection.grant_audience_replaced"() { return T("lib.activityFormat.changedHumanAccessFor"); },
  get "tool_connection.grant_added"() { return T("lib.activityFormat.addedCredentialsTo"); },
  get "tool_connection.grant_revoked"() { return T("lib.activityFormat.revokedCredentialsFrom"); },
  get "tool_connection.google_access_ended"() { return T("lib.activityFormat.confirmedGoogleAccessEnded"); },
  get "tool_connection.google_access_not_ended"() { return T("lib.activityFormat.stoppedTryingToEnd"); },
  get "tool_connection.grant_delegated"() { return T("lib.activityFormat.delegatedCredentialsFor"); },
  get "tool_connection.grant_delegation_revoked"() { return T("lib.activityFormat.revokedCredentialDelegationFor"); },
  get "tool_connection.content_deletion_requested"() { return T("lib.activityFormat.askedToDeleteStored"); },
  get "tool_connection.content_deletion_started"() { return T("lib.activityFormat.startedDeletingStoredContent"); },
  get "tool_connection.content_deleted"() { return T("lib.activityFormat.deletedStoredContentFrom"); },
  get "issue.connection_content_deleted"() { return T("lib.activityFormat.deletedConnectedAppContent"); },
  get "issue.connection_content_deletion_incomplete"() { return T("lib.activityFormat.partlyDeletedConnectedApp"); },
};

const ISSUE_ACTIVITY_LABELS: Record<string, string> = {
  get "issue.created"() { return T("lib.activityFormat.createdTheIssue"); },
  get "issue.updated"() { return T("lib.activityFormat.updatedTheIssue"); },
  get "issue.checked_out"() { return T("lib.activityFormat.checkedOutTheIssue"); },
  get "issue.released"() { return T("lib.activityFormat.releasedTheIssue"); },
  get "issue.comment_added"() { return T("lib.activityFormat.addedAComment"); },
  get "issue.comment_cancelled"() { return T("lib.activityFormat.cancelledAQueuedComment2"); },
  get "issue.queued_comment_edited"() { return T("lib.activityFormat.editedAQueuedComment2"); },
  get "issue.queued_comments_reordered"() { return T("lib.activityFormat.reorderedQueuedComments"); },
  get "issue.queued_comment_discarded"() { return T("lib.activityFormat.discardedAQueuedComment2"); },
  get "issue.comment_deleted"() { return T("lib.activityFormat.deletedAComment"); },
  get "issue.feedback_vote_saved"() { return T("lib.activityFormat.savedFeedbackOnAn"); },
  get "issue.attachment_added"() { return T("lib.activityFormat.addedAnAttachment"); },
  get "issue.attachment_removed"() { return T("lib.activityFormat.removedAnAttachment"); },
  get "issue.document_created"() { return T("lib.activityFormat.createdADocument"); },
  get "issue.document_updated"() { return T("lib.activityFormat.updatedADocument"); },
  get "issue.document_locked"() { return T("lib.activityFormat.lockedADocument"); },
  get "issue.document_unlocked"() { return T("lib.activityFormat.unlockedADocument"); },
  get "issue.document_deleted"() { return T("lib.activityFormat.deletedADocument"); },
  get "issue.monitor_scheduled"() { return T("lib.activityFormat.scheduledAMonitor"); },
  get "issue.monitor_triggered"() { return T("lib.activityFormat.triggeredAMonitor"); },
  get "issue.monitor_cleared"() { return T("lib.activityFormat.clearedAMonitor"); },
  get "issue.monitor_skipped"() { return T("lib.activityFormat.skippedAMonitor"); },
  get "issue.monitor_exhausted"() { return T("lib.activityFormat.exhaustedAMonitor"); },
  get "issue.monitor_recovery_wake_queued"() { return T("lib.activityFormat.queuedAMonitorRecovery"); },
  get "issue.monitor_recovery_issue_created"() { return T("lib.activityFormat.createdAMonitorRecovery"); },
  get "issue.monitor_escalated_to_board"() { return T("lib.activityFormat.escalatedAMonitorTo"); },
  get "issue.deleted"() { return T("lib.activityFormat.deletedTheIssue"); },
  get "issue.successful_run_handoff_required"() { return T("lib.activityFormat.runFinishedWithoutA"); },
  get "issue.successful_run_handoff_resolved"() { return T("lib.activityFormat.nextStepChosen"); },
  get "issue.successful_run_handoff_escalated"() { return T("lib.activityFormat.runFinishedWithoutA2"); },
  get "issue.cross_issue_influence_cap_rejected"() { return T("lib.activityFormat.hitThePerRun"); },
  get "issue.cross_issue_influence_observed"() { return T("lib.activityFormat.madeACrossTask"); },
  get "issue.attribution_spoof_rejected"() { return T("lib.activityFormat.triedToChooseIts"); },
  get "issue.recovery_action_opened"() { return T("lib.activityFormat.openedASourceScoped"); },
  get "issue.workspace_recovered"() { return T("lib.activityFormat.savedWorkRecovered"); },
  get "issue.retry_continued_from_saved_work"() { return T("lib.activityFormat.retryContinuedFromSaved"); },
  get "issue.workspace_recovery_requested"() { return T("lib.activityFormat.requestedWorkspaceRecovery"); },
  get "issue.previous_run_files_waiting"() { return T("lib.activityFormat.stillWorkingToSave", { product: "Paperclip" }); },
  get "issue.previous_run_files_lost"() { return T("lib.activityFormat.couldNotSaveThe"); },
  get "issue.recovery_action_resolved"() { return T("lib.activityFormat.resolvedTheRecoveryAction2"); },
  get "issue.recovery_action_escalated"() { return T("lib.activityFormat.escalatedTheRecoveryAction2"); },
  get "issue.accepted_plan_decomposition_updated"() { return T("lib.activityFormat.updatedTheAcceptedPlan"); },
  get "agent.created"() { return T("lib.activityFormat.createdAnAgent"); },
  get "agent.updated"() { return T("lib.activityFormat.updatedTheAgent"); },
  get "agent.paused"() { return T("lib.activityFormat.pausedTheAgent"); },
  get "agent.resumed"() { return T("lib.activityFormat.resumedTheAgent"); },
  get "agent.error_cleared"() { return T("lib.activityFormat.clearedTheAgentError"); },
  get "agent.terminated"() { return T("lib.activityFormat.terminatedTheAgent"); },
  get "heartbeat.invoked"() { return T("lib.activityFormat.invokedAHeartbeat"); },
  get "heartbeat.cancelled"() { return T("lib.activityFormat.cancelledAHeartbeat"); },
  get "heartbeat.output_stale_source_resolved"() { return T("lib.activityFormat.systemFoldedAStale"); },
  get "heartbeat.output_stale_recovery_recursion_refused"() { return T("lib.activityFormat.refusedRecoveryOnRecovery2"); },
  get "approval.created"() { return T("lib.activityFormat.requestedApproval"); },
  get "approval.approved"() { return T("lib.activityFormat.approved"); },
  get "approval.rejected"() { return T("lib.activityFormat.rejected"); },
  get "issue.thread_interaction_created"() { return T("lib.activityFormat.askedForADecision2"); },
  get "issue.thread_interaction_accepted"() { return T("lib.activityFormat.acceptedTheRequest"); },
  get "issue.thread_interaction_rejected"() { return T("lib.activityFormat.rejectedTheRequest"); },
  get "issue.thread_interaction_answered"() { return T("lib.activityFormat.answeredTheRequest"); },
  get "issue.thread_interaction_withdrawn"() { return T("lib.activityFormat.withdrewTheRequest"); },
  get "issue.thread_interaction_cancelled"() { return T("lib.activityFormat.cancelledTheRequest"); },
  get "issue.thread_interaction_skipped"() { return T("lib.activityFormat.skippedTheRequest"); },
  get "issue.thread_interaction_dismissed"() { return T("lib.activityFormat.deferredTheRequest"); },
  get "issue.thread_interaction_expired"() { return T("lib.activityFormat.expiredTheRequest"); },
  get "issue.thread_interaction_item_verdicts_submitted"() { return T("lib.activityFormat.submittedVerdictsOnThe"); },
  get "issue.stalled_review_decided"() { return T("lib.activityFormat.recordedAReviewVerdict2"); },
  get "issue.connection_content_deleted"() { return T("lib.activityFormat.deletedConnectedAppContent2"); },
  get "issue.connection_content_deletion_incomplete"() { return T("lib.activityFormat.partlyDeletedConnectedApp2"); },
};

const ENTITY_LABELS: Record<string, string> = {
  get company() { return T("lib.activityFormat.theOrganization"); },
  get agent() { return T("lib.activityFormat.anAgent"); },
  get goal() { return T("lib.activityFormat.aGoal"); },
  get project() { return T("lib.activityFormat.aProject"); },
  get routine() { return T("lib.activityFormat.aRoutine"); },
  get heartbeat_run() { return T("lib.activityFormat.aRun"); },
  get approval() { return T("lib.activityFormat.anApproval"); },
  get tool_connection() { return T("lib.activityFormat.theConnection"); },
  get tool_application() { return T("lib.activityFormat.theApp"); },
};

function readText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function googleProviderAccessResult(details: ActivityDetails): string | null {
  const access = asRecord(details?.providerAccess);
  return access?.provider === "google" ? readText(access.result) : null;
}

function formatToolLabel(details: ActivityDetails): string {
  const name = readText(details?.upstreamToolName)
    ?? readText(details?.tool)?.replace(/^(?:mcp|app)\.[^:]*:|^(?:mcp|app)\.[a-z0-9-]*-[0-9a-f]{8}\./, "").replace(/-[0-9a-f]{16}$/, "");
  const title = readText(details?.toolTitle);
  if (!name) return title ?? "an app action";
  return googleWorkspaceToolTitle(name, title) ?? name.replace(/[._-]+/g, " ");
}

export function formatActivityEntityLabel(entityType: string, details?: Record<string, unknown> | null): string {
  const name = readText(details?.name);
  if (entityType === "tool_application" && name) return name;
  if (entityType === "tool_connection" && googleProviderAccessResult(details)) return "the Google Workspace connection";
  return ENTITY_LABELS[entityType] ?? entityType.replace(/[._]+/g, " ");
}

export function formatActivityOutcome(action: string, details?: Record<string, unknown> | null): string | null {
  if (action === "tool_application.archived" && details?.reason === "last_connection_removed") {
    return T("lib.activityFormat.itsLastConnectionWas");
  }
  return null;
}

/**
 * `issue.stalled_review_decided` carries the verb the actor chose, so the line
 * names the verdict ("approved the review") rather than the generic action.
 * Mirrors `StalledReviewDecisionAction` in shared.
 */
const STALLED_REVIEW_DECISION_LABELS: Record<string, string> = {
  get approve() { return T("lib.activityFormat.approvedTheReview"); },
  get request_changes() { return T("lib.activityFormat.requestedChangesOnThe"); },
  get send_back() { return T("lib.activityFormat.sentTheReviewBack"); },
};

/**
 * `issue.thread_interaction_accepted` / `_rejected` fire for *every* interaction
 * kind, not only for a review. A task suggestion or a question is accepted, not
 * approved, so the kind on the event picks the verb. Kinds absent from a map
 * keep the neutral "accepted the request" wording from the tables above, which
 * is also the fallback for an event that carries no kind.
 */
const INTERACTION_ACCEPTED_LABELS: Record<string, string> = {
  get request_confirmation() { return T("lib.activityFormat.approvedTheRequest"); },
  get request_checkbox_confirmation() { return T("lib.activityFormat.approvedTheRequest"); },
  get suggest_tasks() { return T("lib.activityFormat.acceptedTheTaskSuggestions"); },
  get ask_user_questions() { return T("lib.activityFormat.acceptedTheAnswers"); },
};

const INTERACTION_REJECTED_LABELS: Record<string, string> = {
  get request_confirmation() { return T("lib.activityFormat.rejectedTheRequest"); },
  get request_checkbox_confirmation() { return T("lib.activityFormat.rejectedTheRequest"); },
  get suggest_tasks() { return T("lib.activityFormat.declinedTheTaskSuggestions"); },
  get ask_user_questions() { return T("lib.activityFormat.declinedTheQuestions"); },
};

/**
 * Kind-aware wording for an interaction outcome, or `null` when the tables
 * above already say it well enough.
 */
function formatInteractionOutcomeLabel(action: string, details: ActivityDetails): string | null {
  const table = action === "issue.thread_interaction_accepted"
    ? INTERACTION_ACCEPTED_LABELS
    : action === "issue.thread_interaction_rejected"
      ? INTERACTION_REJECTED_LABELS
      : null;
  if (!table) return null;
  const kind = typeof details?.interactionKind === "string" ? details.interactionKind : null;
  return kind ? table[kind] ?? null : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function humanizeValue(value: unknown): string {
  if (typeof value !== "string") return String(value ?? "none");
  return value.replace(/_/g, " ");
}

function isActivityParticipant(value: unknown): value is ActivityParticipant {
  const record = asRecord(value);
  if (!record) return false;
  return record.type === "agent" || record.type === "user";
}

function isActivityIssueReference(value: unknown): value is ActivityIssueReference {
  return asRecord(value) !== null;
}

function readParticipants(details: ActivityDetails, key: string): ActivityParticipant[] {
  const value = details?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter(isActivityParticipant);
}

function readIssueReferences(details: ActivityDetails, key: string): ActivityIssueReference[] {
  const value = details?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter(isActivityIssueReference);
}

function formatUserLabel(userId: string | null | undefined, options: ActivityFormatOptions = {}): string {
  if (!userId || userId === "local-board") return "Board";
  if (options.currentUserId && userId === options.currentUserId) return "You";
  const profile = options.userProfileMap?.get(userId);
  if (profile) return profile.label;
  return `user ${userId.slice(0, 5)}`;
}

function formatParticipantLabel(participant: ActivityParticipant, options: ActivityFormatOptions): string {
  if (participant.type === "agent") {
    const agentId = participant.agentId ?? "";
    return options.agentMap?.get(agentId)?.name ?? "agent";
  }
  return formatUserLabel(participant.userId, options);
}

function formatIssueReferenceLabel(reference: ActivityIssueReference): string {
  if (reference.identifier) return reference.identifier;
  if (reference.title) return reference.title;
  if (reference.id) return reference.id.slice(0, 8);
  return "task";
}

function formatChangedEntityLabel(
  singular: string,
  plural: string,
  labels: string[],
): string {
  if (labels.length <= 0) return plural;
  if (labels.length === 1) return `${singular} ${labels[0]}`;
  return `${labels.length} ${plural}`;
}

function readNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function readStringArrayLength(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return value.filter((entry) => typeof entry === "string" && entry.length > 0).length;
}

function formatAcceptedPlanDecompositionDetail(details: ActivityDetails): string | null {
  if (!details) return null;
  const status = typeof details.status === "string" ? details.status : null;
  const requested = readNumber(details.requestedChildCount);
  const totalChildren = readStringArrayLength(details.childIssueIds);
  const newlyCreated = readStringArrayLength(details.newlyCreatedChildIssueIds);
  const reused = Math.max(0, totalChildren - newlyCreated);
  const parts: string[] = [];
  if (newlyCreated > 0) parts.push(`created ${newlyCreated} new`);
  if (reused > 0) parts.push(`reused ${reused} existing`);
  if (parts.length === 0 && requested !== null) parts.push(`${requested} requested`);
  const summary = parts.length > 0 ? parts.join(", ") : null;
  if (status === "completed" && summary) return `decomposition completed (${summary})`;
  if (status === "completed") return "decomposition completed";
  if (status === "in_flight" && summary) return `decomposition in flight (${summary})`;
  return summary;
}

function formatIssueUpdatedVerb(details: ActivityDetails): string | null {
  if (!details) return null;
  const previous = asRecord(details._previous) ?? {};
  if (details.status !== undefined) {
    const from = previous.status;
    const to = humanizeValue(details.status === "in_review" && details.externalConversationState === "waiting" ? "idle" : details.status);
    return from
      ? `changed status from ${humanizeValue(from)} to ${to} on`
      : `changed status to ${to} on`;
  }
  if (details.priority !== undefined) {
    const from = previous.priority;
    return from
      ? `changed priority from ${humanizeValue(from)} to ${humanizeValue(details.priority)} on`
      : `changed priority to ${humanizeValue(details.priority)} on`;
  }
  return null;
}

function formatAssigneeName(details: ActivityDetails, options: ActivityFormatOptions): string | null {
  if (!details) return null;
  const agentId = details.assigneeAgentId;
  const userId = details.assigneeUserId;
  if (typeof agentId === "string" && agentId) {
    return options.agentMap?.get(agentId)?.name ?? "agent";
  }
  if (typeof userId === "string" && userId) {
    return formatUserLabel(userId, options);
  }
  return null;
}

function formatIssueUpdatedAction(details: ActivityDetails, options: ActivityFormatOptions = {}): string | null {
  if (!details) return null;
  const previous = asRecord(details._previous) ?? {};
  const parts: string[] = [];

  if (details.status !== undefined) {
    const from = previous.status;
    const to = humanizeValue(details.status === "in_review" && details.externalConversationState === "waiting" ? "idle" : details.status);
    parts.push(
      from
        ? `changed the status from ${humanizeValue(from)} to ${to}`
        : `changed the status to ${to}`,
    );
  }
  if (details.priority !== undefined) {
    const from = previous.priority;
    parts.push(
      from
        ? `changed the priority from ${humanizeValue(from)} to ${humanizeValue(details.priority)}`
        : `changed the priority to ${humanizeValue(details.priority)}`,
    );
  }
  if (details.assigneeAgentId !== undefined || details.assigneeUserId !== undefined) {
    const assigneeName = formatAssigneeName(details, options);
    parts.push(assigneeName ? `made ${assigneeName} responsible for the task` : "cleared the responsible");
  }
  if (details.reviewPolicy !== undefined) {
    // `null` is the default ("anyone can approve"), so it must not read as
    // "changed the review policy to none" (PAP-16506).
    parts.push(`changed who can approve to ${formatReviewPolicyValue(details.reviewPolicy)}`);
  }
  if (details.title !== undefined) parts.push("updated the title");
  if (details.description !== undefined) parts.push("updated the description");

  return parts.length > 0 ? parts.join(", ") : null;
}

function formatStructuredIssueChange(input: {
  action: string;
  details: ActivityDetails;
  options: ActivityFormatOptions;
  forIssueDetail: boolean;
}): string | null {
  const details = input.details;
  if (!details) return null;

  if (input.action === "issue.blockers_updated") {
    const added = readIssueReferences(details, "addedBlockedByIssues").map(formatIssueReferenceLabel);
    const removed = readIssueReferences(details, "removedBlockedByIssues").map(formatIssueReferenceLabel);
    if (added.length > 0 && removed.length === 0) {
      const changed = formatChangedEntityLabel("blocker", "blockers", added);
      return input.forIssueDetail ? `added ${changed}` : `added ${changed} to`;
    }
    if (removed.length > 0 && added.length === 0) {
      const changed = formatChangedEntityLabel("blocker", "blockers", removed);
      return input.forIssueDetail ? `removed ${changed}` : `removed ${changed} from`;
    }
    return input.forIssueDetail ? "updated blockers" : "updated blockers on";
  }

  if (input.action === "issue.reviewers_updated" || input.action === "issue.approvers_updated") {
    const added = readParticipants(details, "addedParticipants").map((participant) => formatParticipantLabel(participant, input.options));
    const removed = readParticipants(details, "removedParticipants").map((participant) => formatParticipantLabel(participant, input.options));
    const singular = input.action === "issue.reviewers_updated" ? "reviewer" : "approver";
    const plural = input.action === "issue.reviewers_updated" ? "reviewers" : "approvers";
    if (added.length > 0 && removed.length === 0) {
      const changed = formatChangedEntityLabel(singular, plural, added);
      return input.forIssueDetail ? `added ${changed}` : `added ${changed} to`;
    }
    if (removed.length > 0 && added.length === 0) {
      const changed = formatChangedEntityLabel(singular, plural, removed);
      return input.forIssueDetail ? `removed ${changed}` : `removed ${changed} from`;
    }
    return input.forIssueDetail ? `updated ${plural}` : `updated ${plural} on`;
  }

  return null;
}

export function formatActivityVerb(
  action: string,
  details?: Record<string, unknown> | null,
  options: ActivityFormatOptions = {},
): string {
  if (action.startsWith("tool_gateway.")) {
    const tool = formatToolLabel(details);
    const isTest = details?.source === "test";
    if (action === "tool_gateway.call_completed") return `${isTest ? "tested" : "used"} ${tool} on`;
    if (action === "tool_gateway.call_allowed") return `${isTest ? "started a test of" : "was allowed to use"} ${tool} on`;
    if (action === "tool_gateway.call_denied") return `was blocked from using ${tool} on`;
    if (action === "tool_gateway.approval_requested") return `asked to use ${tool} on`;
    if (action === "tool_gateway.call_failed") return `could not ${isTest ? "test" : "use"} ${tool} on`;
    if (action === "tool_gateway.call_deferred") return `could not finish ${isTest ? "testing" : "using"} ${tool} on`;
    if (action === "tool_gateway.session_created") return "opened an app session for";
    if (action === "tool_gateway.session_rejected") return "was blocked from opening an app session for";
    if (action === "tool_gateway.discovery") return "discovered app actions for";
  }

  if (action === "issue.updated") {
    const issueUpdatedVerb = formatIssueUpdatedVerb(details);
    if (issueUpdatedVerb) return issueUpdatedVerb;
  }

  if (action === "issue.stalled_review_decided") {
    const decision = typeof details?.action === "string" ? details.action : null;
    const label = decision ? STALLED_REVIEW_DECISION_LABELS[decision] : null;
    if (label) return `${label} on`;
  }

  const outcomeLabel = formatInteractionOutcomeLabel(action, details);
  if (outcomeLabel) return `${outcomeLabel} on`;

  const structuredChange = formatStructuredIssueChange({
    action,
    details,
    options,
    forIssueDetail: false,
  });
  if (structuredChange) return structuredChange;

  return ACTIVITY_ROW_VERBS[action] ?? action.replace(/[._]/g, " ");
}

export function formatIssueActivityAction(
  action: string,
  details?: Record<string, unknown> | null,
  options: ActivityFormatOptions = {},
): string {
  if (action === "issue.updated") {
    const issueUpdatedAction = formatIssueUpdatedAction(details, options);
    if (issueUpdatedAction) return issueUpdatedAction;
  }

  const structuredChange = formatStructuredIssueChange({
    action,
    details,
    options,
    forIssueDetail: true,
  });
  if (structuredChange) return structuredChange;

  if (action === "issue.accepted_plan_decomposition_updated") {
    const detail = formatAcceptedPlanDecompositionDetail(details);
    if (detail) return detail;
  }

  if (action === "issue.stalled_review_decided") {
    const decision = typeof details?.action === "string" ? details.action : null;
    const label = decision ? STALLED_REVIEW_DECISION_LABELS[decision] : null;
    if (label) return label;
  }

  const outcomeLabel = formatInteractionOutcomeLabel(action, details);
  if (outcomeLabel) return outcomeLabel;

  if (action.startsWith("issue.monitor_") && details) {
    const serviceName = typeof details.serviceName === "string" && details.serviceName.trim()
      ? details.serviceName.trim()
      : null;
    const base = ISSUE_ACTIVITY_LABELS[action] ?? action.replace(/[._]/g, " ");
    return serviceName ? `${base} for ${serviceName}` : base;
  }

  if (
    (
      action === "issue.document_created" ||
      action === "issue.document_updated" ||
      action === "issue.document_locked" ||
      action === "issue.document_unlocked" ||
      action === "issue.document_deleted"
    ) &&
    details
  ) {
    const key = typeof details.key === "string" ? details.key : "document";
    const title = typeof details.title === "string" && details.title ? ` (${details.title})` : "";
    return `${ISSUE_ACTIVITY_LABELS[action] ?? action} ${key}${title}`;
  }

  return ISSUE_ACTIVITY_LABELS[action] ?? action.replace(/[._]/g, " ");
}
