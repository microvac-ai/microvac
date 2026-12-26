import { randomUUID } from "node:crypto";
import { and, eq, notInArray } from "drizzle-orm";
import { issueExecutionDecisions, issueRelations, issues as issueRows, type Db } from "@paperclipai/db";
import { notFound, unprocessable } from "../../errors.js";
import { executionWorkspaceService } from "../../services/execution-workspaces.js";
import type { ActivityPublication } from "../../services/index.js";
import {
  applyIssueExecutionPolicyTransition,
  normalizeStoredIssueExecutionPolicy,
} from "../../services/issue-execution-policy.js";
import { assertIssueReviewVerdictActorAllowed } from "../../services/issue-review-policy.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import type { WorkspaceRetry } from "./recovery-resolve-gates.js";
import type { ActiveRecoveryAction } from "./recovery-route-deps.js";

/** Work that must wait until the transaction commits. */
export type PostCommitWork = {
  publications: ActivityPublication[];
  issueActions: IssuePostCommitAction[];
};

type StatusChange = {
  active: ActiveRecoveryAction;
  workspaceRetry: WorkspaceRetry;
  repairedWorkspaceSettings: Record<string, unknown> | undefined;
  postCommit: PostCommitWork;
};

/** Gives the source issue its requested status. Returns the current issue. */
export async function applySourceStatus(context: RecoveryResolveContext, change: StatusChange) {
  const { deps, req, body: { outcome, sourceIssueStatus }, lockedIssue } = context;
  if (sourceIssueStatus === lockedIssue.status) return lockedIssue;
  if (outcome === "blocked") await assertHasUnresolvedBlocker(context);
  await deps.assertNativeRunKeepsOwnExecutionLock(req, lockedIssue, sourceIssueStatus);
  // The source row is locked in this transaction, so the check holds until the write.
  await deps.assertAgentStatusChangeKeepsLiveRunBound(req, lockedIssue, {
    requestedStatus: sourceIssueStatus,
    assigneeWillChange: false,
    stopsGoalOnCompletion: false,
    refreshLock: false,
  });
  const safeHandBack = isSafeHandBack(context, change.active);
  if (safeHandBack) {
    await deps.assertSafeRecoveryHandBackGates({ req, issue: lockedIssue, recoveryAction: change.active });
  } else {
    await deps.requireRecoverySourceMutationAuthority(req, lockedIssue);
  }
  await selectRetryWorkspace(context, change);
  await assertReviewVerdictAllowed(context);
  const updateFields: Record<string, unknown> = {
    status: sourceIssueStatus,
    ...(change.repairedWorkspaceSettings ? { executionWorkspaceSettings: change.repairedWorkspaceSettings } : {}),
  };
  if (!safeHandBack) await applyExecutionPolicy(context, updateFields);
  return updateSourceIssue(context, updateFields, change.postCommit);
}

async function assertHasUnresolvedBlocker({ tx, lockedIssue }: RecoveryResolveContext) {
  const unresolvedBlockers = await tx
    .select({ id: issueRows.id })
    .from(issueRelations)
    .innerJoin(issueRows, eq(issueRelations.issueId, issueRows.id))
    .where(and(
      eq(issueRelations.companyId, lockedIssue.companyId),
      eq(issueRelations.relatedIssueId, lockedIssue.id),
      eq(issueRelations.type, "blocks"),
      notInArray(issueRows.status, ["done", "cancelled"]),
    ))
    .limit(1);
  if (unresolvedBlockers.length === 0) {
    throw unprocessable(
      "Blocked recovery resolution requires an unresolved first-class blocker on the source issue",
    );
  }
}

function isSafeHandBack({ body, lockedIssue }: RecoveryResolveContext, active: ActiveRecoveryAction) {
  return body.outcome === "restored" && body.sourceIssueStatus === "todo"
    && active.returnOwnerAgentId != null
    && lockedIssue.assigneeAgentId === active.returnOwnerAgentId;
}

async function selectRetryWorkspace(
  { req, tx, lockedIssue }: RecoveryResolveContext,
  { active, workspaceRetry }: StatusChange,
) {
  if (!workspaceRetry?.selection) return;
  await executionWorkspaceService(tx as unknown as Db).selectTaskWorkspace({
    companyId: lockedIssue.companyId, issueId: lockedIssue.id, actor: req.actor,
    selection: workspaceRetry.selection, expectedBindingRevision: lockedIssue.workspaceBindingRevision,
    requestKey: active.id, source: "recovery",
  });
}

async function assertReviewVerdictAllowed({ tx, body, actor, lockedIssue }: RecoveryResolveContext) {
  const closes = body.sourceIssueStatus === "done" || body.sourceIssueStatus === "cancelled";
  if (lockedIssue.status !== "in_review" || !closes) return;
  if (lockedIssue.reviewPolicy == null || lockedIssue.reviewPolicy === "anyone") return;
  await assertIssueReviewVerdictActorAllowed(tx as unknown as Db, {
    issue: lockedIssue,
    actor: { type: actor.actorType, id: actor.actorId },
  });
}

/** Adds the fields that the review path and the execution policy require to `updateFields`. */
async function applyExecutionPolicy(context: RecoveryResolveContext, updateFields: Record<string, unknown>) {
  const { deps, req, body, actor, lockedIssue } = context;
  await deps.assertInReviewReviewPath({
    existing: lockedIssue,
    updateFields,
    actorType: actor.actorType,
    actorId: actor.actorId,
    actorAgentId: actor.agentId,
    actorRunId: actor.runId,
  });
  const executionPolicy = normalizeStoredIssueExecutionPolicy(lockedIssue.executionPolicy ?? null);
  const transition = applyIssueExecutionPolicyTransition({
    issue: lockedIssue,
    policy: executionPolicy,
    previousPolicy: executionPolicy,
    requestedStatus: body.sourceIssueStatus,
    requestedAssigneePatch: {},
    actor: {
      agentId: actor.agentId ?? null,
      userId: actor.actorType === "user" ? actor.actorId : null,
    },
    allowBoardOverride: req.actor.type === "board" && req.actor.source !== "mcp_oauth",
    commentBody: body.resolutionNote ?? null,
  });
  Object.assign(updateFields, transition.patch);
  if (transition.decision) await recordPolicyDecision(context, updateFields, transition.decision);
}

type PolicyDecision = NonNullable<ReturnType<typeof applyIssueExecutionPolicyTransition>["decision"]>;

async function recordPolicyDecision(
  { tx, actor, lockedIssue }: RecoveryResolveContext,
  updateFields: Record<string, unknown>,
  decision: PolicyDecision,
) {
  const decisionId = randomUUID();
  const nextExecutionState = updateFields.executionState;
  if (!nextExecutionState || typeof nextExecutionState !== "object") {
    throw new Error("Execution policy decision patch is missing executionState");
  }
  updateFields.executionState = { ...nextExecutionState, lastDecisionId: decisionId };
  await tx.insert(issueExecutionDecisions).values({
    id: decisionId,
    companyId: lockedIssue.companyId,
    issueId: lockedIssue.id,
    stageId: decision.stageId,
    stageType: decision.stageType,
    actorAgentId: actor.agentId ?? null,
    actorUserId: actor.actorType === "user" ? actor.actorId : null,
    outcome: decision.outcome,
    body: decision.body,
    createdByRunId: actor.runId ?? null,
  });
}

async function updateSourceIssue(
  { deps, req, tx, body, actor }: RecoveryResolveContext,
  updateFields: Record<string, unknown>,
  { publications, issueActions }: PostCommitWork,
) {
  const id = req.params.id as string;
  const issueUpdate = {
    ...updateFields,
    actorAgentId: actor.agentId ?? null,
    actorUserId: actor.actorType === "user" ? actor.actorId : null,
  };
  const closes = body.sourceIssueStatus === "done" || body.sourceIssueStatus === "cancelled";
  const updatedIssue = closes
    ? await deps.svc.update(id, issueUpdate, tx, publications, issueActions)
    : await deps.svc.update(id, issueUpdate, tx, publications);
  if (!updatedIssue) throw notFound("Issue not found");
  return updatedIssue;
}
