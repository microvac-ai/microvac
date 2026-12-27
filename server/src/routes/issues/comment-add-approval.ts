import { randomUUID } from "node:crypto";
import { issueExecutionDecisions, type Db } from "@paperclipai/db";
import { publishActivity, type ActivityPublication } from "../../services/index.js";
import {
  applyIssueExecutionPolicyTransition,
  parseIssueExecutionState,
  type normalizeStoredIssueExecutionPolicy,
} from "../../services/issue-execution-policy.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import { userIdOf, type CommentPlan, type CommentState } from "./comment-add-context.js";
import type { CommentIssue, AddedComment } from "./comment-add-deps.js";
import { insertComment, readCommentOptions } from "./comment-add-insert.js";
import { recordSwarmRequest } from "./comment-add-swarm.js";
import { AutoApprovalIssueMissingError } from "./comment-review-approval.js";
import { buildExecutionStageWakeup, type ParsedExecutionState } from "./execution-stage-wakeup.js";
import { logIssueActivity } from "./issue-activity.js";

type ReviewPolicy = ReturnType<typeof normalizeStoredIssueExecutionPolicy>;
type Transition = ReturnType<typeof applyIssueExecutionPolicyTransition>;
type Approval = { transition: Transition; decisionId: string | null };

function approveReview({ req, actor }: CommentPlan, issue: CommentIssue, policy: ReviewPolicy): Approval {
  const transition = applyIssueExecutionPolicyTransition({
    issue,
    policy,
    requestedStatus: "done",
    requestedAssigneePatch: {},
    actor: { agentId: actor.agentId ?? null, userId: userIdOf(actor) },
    commentBody: req.body.body,
  });
  if (!transition.decision) return { transition, decisionId: null };
  const decisionId = randomUUID();
  const nextState = transition.patch.executionState;
  if (!nextState || typeof nextState !== "object") {
    throw new Error("Execution policy decision patch is missing executionState");
  }
  transition.patch.executionState = { ...nextState, lastDecisionId: decisionId };
  return { transition, decisionId };
}

async function recordDecision(tx: Db, { actor }: CommentPlan, issue: CommentIssue, approval: Approval) {
  const { decision } = approval.transition;
  if (!decision || !approval.decisionId) return;
  await tx.insert(issueExecutionDecisions).values({
    id: approval.decisionId,
    companyId: issue.companyId,
    issueId: issue.id,
    stageId: decision.stageId,
    stageType: decision.stageType,
    actorAgentId: actor.agentId ?? null,
    actorUserId: userIdOf(actor),
    outcome: decision.outcome,
    body: decision.body,
    createdByRunId: actor.runId ?? null,
  });
}

/**
 * Saves the comment and the approval in one transaction. Without it, an error from the status
 * update would leave an orphan comment without the corresponding state change.
 */
async function commitApproval(plan: CommentPlan, state: CommentState, approval: Approval) {
  const { deps, id, actor } = plan;
  const { patch } = approval.transition;
  const updatePatch = {
    ...patch,
    status: typeof patch.status === "string" ? patch.status : "done",
    actorAgentId: actor.agentId ?? null,
    actorUserId: userIdOf(actor),
  };
  const options = await readCommentOptions(plan, state);
  const publications: ActivityPublication[] = [];
  const actions: IssuePostCommitAction[] = [];
  const collectsPublications = actor.actorType === "user" && state.currentIssue.status !== "done";
  const result = await deps.db.transaction(async (transaction) => {
    const tx = transaction as unknown as Db;
    const comment = await insertComment(plan, options, tx);
    await recordSwarmRequest(tx, plan, state, comment.id);
    const issue = await deps.svc.update(
      id, updatePatch, tx, collectsPublications ? publications : undefined, actions,
    );
    // Throw (not return null) so drizzle rolls back the inserted comment when the issue
    // has been concurrently deleted between the initial fetch and the in-transaction update.
    if (!issue) throw new AutoApprovalIssueMissingError();
    await recordDecision(tx, plan, issue, approval);
    return { comment, issue };
  });
  for (const publication of publications) publishActivity(publication);
  await deps.flushIssuePostCommitActions(actions);
  return result;
}

/** Returns null when the issue does not exist any more. */
export async function saveApprovingComment(
  plan: CommentPlan,
  state: CommentState,
  review: { executionState: ParsedExecutionState; policy: ReviewPolicy },
): Promise<AddedComment | null> {
  const { deps, res, actor } = plan;
  const before = state.currentIssue;
  const approval = approveReview(plan, before, review.policy);
  const saved = await commitApproval(plan, state, approval).catch((err: unknown) => {
    if (err instanceof AutoApprovalIssueMissingError) return null;
    throw err;
  });
  if (!saved) {
    res.status(404).json({ error: "Issue not found" });
    return null;
  }
  state.issueBeforeDecision = before;
  state.currentIssue = saved.issue;
  // Every other in_review -> done path emits an `issue.updated` activity, so emit one here too.
  if (before.status !== saved.issue.status) {
    await logIssueActivity(deps.db, saved.issue, actor, "issue.updated", {
      status: saved.issue.status,
      identifier: saved.issue.identifier,
      source: "auto_approval_comment",
      _previous: { status: before.status },
    });
  }
  state.stageWakeup = buildExecutionStageWakeup({
    issueId: saved.issue.id,
    previousState: review.executionState,
    nextState: parseIssueExecutionState(saved.issue.executionState),
    interruptedRunId: state.interruptedRunId,
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
  });
  return saved.comment;
}
