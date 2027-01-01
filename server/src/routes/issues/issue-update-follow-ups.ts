import { logger } from "../../middleware/logger.js";
import { telemetryAdapterType } from "../../services/agent-task-run-telemetry.js";
import { logActivity } from "../../services/index.js";
import { normalizeStoredIssueExecutionPolicy } from "../../services/issue-execution-policy.js";
import { summarizeIssueMonitor } from "../../services/issue-monitors.js";
import { resolveTelemetryPerson, withTelemetryActor } from "../../telemetry-company-scope.js";
import { getTelemetryClient } from "../../telemetry.js";
import { summarizeIssueRelationForActivity } from "./reference-activity.js";
import { trackAgentTaskCompleted } from "@paperclipai/shared/telemetry";
import type { CommentIssue } from "./comment-route-deps.js";
import { diffExecutionParticipants, type NormalizedExecutionPolicy } from "./execution-participants.js";
import type { RouteActor } from "./issue-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { UpdatedIssue } from "./issue-update-wakeup-queue.js";

type FollowUpDeps = Pick<
  UpdateIssueRouteDeps,
  "db" | "svc" | "agentsSvc" | "companySkillsSvc" | "listSuccessfulRunHandoffStates"
>;
type Relations = Awaited<ReturnType<UpdateIssueRouteDeps["svc"]["getRelationSummaries"]>>;

export type IssueUpdateFollowUpInput = {
  existing: CommentIssue;
  issue: UpdatedIssue;
  actor: RouteActor;
  /** The user that the agent run works for. */
  runOwnerUserId: string | null | undefined;
  /** The blocker ids in the request, or null when the request does not edit them. */
  requestedBlockerIds: string[] | null;
  previousRelations: Relations | null;
  nextRelations: Relations | null;
  previousExecutionPolicy: NormalizedExecutionPolicy | null;
  nextExecutionPolicy: NormalizedExecutionPolicy | null;
};

/** Records what a committed task update changed, apart from the update itself. */
export async function recordIssueUpdateFollowUps(deps: FollowUpDeps, input: IssueUpdateFollowUpInput) {
  await logResolvedHandoff(deps, input);
  await logBlockerChanges(deps, input);
  await logParticipantChanges(deps, input, "review", "issue.reviewers_updated");
  await logParticipantChanges(deps, input, "approval", "issue.approvers_updated");
  await logMonitorChange(deps, input);
  await trackCompletedTask(deps, input);
  await completeSkillTestRun(deps, input);
}

function logIssueEvent(
  { db }: FollowUpDeps,
  { issue, actor }: IssueUpdateFollowUpInput,
  action: string,
  details: Record<string, unknown>,
) {
  return logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action,
    entityType: "issue",
    entityId: issue.id,
    details: { identifier: issue.identifier, ...details },
  });
}

async function logResolvedHandoff(deps: FollowUpDeps, input: IssueUpdateFollowUpInput) {
  const { existing, issue } = input;
  if (existing.status !== "in_progress" || issue.status === "in_progress") return;
  await deps
    .listSuccessfulRunHandoffStates(deps.db, issue.companyId, [issue.id], { hydrateLiveness: false })
    .then(async (handoffStates) => {
      const handoff = handoffStates.get(issue.id);
      if (handoff?.state !== "required") return;
      await logIssueEvent(deps, input, "issue.successful_run_handoff_resolved", {
        sourceRunId: handoff.sourceRunId,
        correctiveRunId: handoff.correctiveRunId,
        resolvedByStatus: issue.status,
      });
    })
    .catch((err) => {
      logger.warn({ err, issueId: issue.id }, "failed to log successful run handoff resolution");
    });
}

async function logBlockerChanges(deps: FollowUpDeps, input: IssueUpdateFollowUpInput) {
  const { requestedBlockerIds } = input;
  if (!requestedBlockerIds) return;
  const previousBlockers = input.previousRelations?.blockedBy ?? [];
  const nextBlockers = input.nextRelations?.blockedBy ?? [];
  const previousIds = new Set(previousBlockers.map((relation) => relation.id));
  const nextIds = new Set(requestedBlockerIds);
  const addedBlockedByIssueIds = [...nextIds].filter((candidate) => !previousIds.has(candidate));
  const removedBlockedByIssueIds = [...previousIds].filter((candidate) => !nextIds.has(candidate));
  if (addedBlockedByIssueIds.length === 0 && removedBlockedByIssueIds.length === 0) return;
  await logIssueEvent(deps, input, "issue.blockers_updated", {
    blockedByIssueIds: requestedBlockerIds,
    addedBlockedByIssueIds,
    removedBlockedByIssueIds,
    blockedByIssues: nextBlockers.map(summarizeIssueRelationForActivity),
    addedBlockedByIssues: nextBlockers
      .filter((relation) => addedBlockedByIssueIds.includes(relation.id))
      .map(summarizeIssueRelationForActivity),
    removedBlockedByIssues: previousBlockers
      .filter((relation) => removedBlockedByIssueIds.includes(relation.id))
      .map(summarizeIssueRelationForActivity),
  });
}

async function logParticipantChanges(
  deps: FollowUpDeps,
  input: IssueUpdateFollowUpInput,
  stage: "review" | "approval",
  action: string,
) {
  const { participants, addedParticipants, removedParticipants } = diffExecutionParticipants(
    input.previousExecutionPolicy,
    input.nextExecutionPolicy,
    stage,
  );
  if (addedParticipants.length === 0 && removedParticipants.length === 0) return;
  await logIssueEvent(deps, input, action, { participants, addedParticipants, removedParticipants });
}

async function logMonitorChange(deps: FollowUpDeps, input: IssueUpdateFollowUpInput) {
  const { existing, issue } = input;
  const previous = summarizeIssueMonitor(existing, input.previousExecutionPolicy);
  const next = summarizeIssueMonitor(issue, normalizeStoredIssueExecutionPolicy(issue.executionPolicy ?? null));
  if (next.nextCheckAt) {
    if (previous.nextCheckAt === next.nextCheckAt && previous.notes === next.notes) return;
    await logIssueEvent(deps, input, "issue.monitor_scheduled", {
      nextCheckAt: next.nextCheckAt,
      previousNextCheckAt: previous.nextCheckAt,
      notes: next.notes,
      scheduledBy: next.scheduledBy,
      serviceName: next.serviceName,
      timeoutAt: next.timeoutAt,
      maxAttempts: next.maxAttempts,
      recoveryPolicy: next.recoveryPolicy,
    });
  } else if (previous.nextCheckAt) {
    await logIssueEvent(deps, input, "issue.monitor_cleared", {
      previousNextCheckAt: previous.nextCheckAt,
      reason: next.clearReason ?? "manual",
      notes: previous.notes,
    });
  }
}

async function trackCompletedTask({ agentsSvc }: FollowUpDeps, input: IssueUpdateFollowUpInput) {
  const { existing, issue, actor } = input;
  if (issue.status !== "done" || existing.status === "done") return;
  const tc = getTelemetryClient();
  if (!tc || !actor.agentId) return;
  const actorAgent = await agentsSvc.getById(actor.agentId);
  if (!actorAgent) return;
  const model = typeof actorAgent.adapterConfig?.model === "string" ? actorAgent.adapterConfig.model : undefined;
  const person = resolveTelemetryPerson({
    taskCreatedByUserId: issue.createdByUserId,
    taskAssignedByUserId: issue.responsibleUserId,
    runOwnerUserId: input.runOwnerUserId,
  });
  withTelemetryActor({ companyId: issue.companyId, person }, () =>
    trackAgentTaskCompleted(tc, {
      agentRole: actorAgent.role,
      agentId: actorAgent.id,
      adapterType: telemetryAdapterType(actorAgent),
      model,
      taskId: issue.id,
    }),
  );
}

async function completeSkillTestRun({ db, companySkillsSvc }: FollowUpDeps, input: IssueUpdateFollowUpInput) {
  const { existing, issue, actor } = input;
  if (issue.harnessKind !== "skill_test" || existing.status === issue.status) return;
  if (issue.status !== "done" && issue.status !== "cancelled") return;
  const completedRun = await companySkillsSvc.completeTestRunForIssue({
    companyId: issue.companyId,
    issueId: issue.id,
    outcome: issue.status === "done" ? "succeeded" : "cancelled",
    error: issue.status === "cancelled" ? "Harness issue was cancelled" : null,
  });
  if (!completedRun) return;
  await logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action: "company.skill_test_run_completed",
    entityType: "company_skill_test_run",
    entityId: completedRun.id,
    issueId: issue.id,
    details: {
      issueId: issue.id,
      status: completedRun.status,
      outputDocumentKey: completedRun.outputDocumentKey,
    },
  });
}
