import type { Request, Response, Router } from "express";
import { addIssueCommentSchema, addIssueSwarmCommentSchema } from "@paperclipai/shared";
import { validate } from "../../middleware/validate.js";
import { ANTIGRAVITY_SWARM_COMMAND, withAntigravitySwarmMarkers } from "../../services/antigravity-swarm.js";
import { getAccessibleResource } from "../authz.js";
import { addChatMessage } from "./comment-add-chat.js";
import type { CommentPlan, CommentState } from "./comment-add-context.js";
import type { AddCommentRouteDeps, AddedComment } from "./comment-add-deps.js";
import { expireSupersededQuestions, recordComment, revalidateRecovery } from "./comment-add-effects.js";
import { permitComment, planComment } from "./comment-add-plan.js";
import { answerResentComment } from "./comment-add-receipt.js";
import type { ReferenceSummary } from "./comment-add-references.js";
import { saveComment } from "./comment-add-save.js";
import { interruptCommentedRun, moveCommentedIssueToTodo, openCommentWorkspace } from "./comment-add-start.js";
import { admitSwarmRequest } from "./comment-add-swarm.js";
import { wakeAgentsForComment } from "./comment-add-wakeups.js";

async function finishComment(
  plan: CommentPlan,
  state: CommentState,
  comment: AddedComment,
  referencesBefore: ReferenceSummary,
) {
  const { deps, res, actor } = plan;
  const { currentIssue } = state;
  const goalSteered = await recordComment(plan, state, comment, referencesBefore);
  const lostReviewPathRef = await expireSupersededQuestions(plan, state, comment);
  const fromAssigneeRun = await deps.commentWasCreatedByAssigneeRun(comment, currentIssue.assigneeAgentId);
  await revalidateRecovery(plan, state);
  void wakeAgentsForComment(plan, state, { comment, goalSteered, lostReviewPathRef, fromAssigneeRun });
  await deps.queueTaskWatchdogEvaluation(currentIssue, actor.runId);
  // The swarm marker comes from the request record committed with the comment.
  const [response] = plan.swarmRequested
    ? await withAntigravitySwarmMarkers(deps.db, currentIssue.companyId, currentIssue.id, [comment])
    : [comment];
  res.status(201).json(response);
}

async function applyComment(plan: CommentPlan) {
  const state = await openCommentWorkspace(plan);
  if (!state) return;
  const referencesBefore = await plan.deps.issueReferencesSvc.listIssueReferenceSummary(plan.issue.id);
  if (!(await moveCommentedIssueToTodo(plan, state))) return;
  if (!(await interruptCommentedRun(plan, state))) return;
  const comment = await saveComment(plan, state);
  if (comment) await finishComment(plan, state, comment, referencesBefore);
}

async function addComment(deps: AddCommentRouteDeps, req: Request, res: Response) {
  const id = req.params.id as string;
  const issue = await getAccessibleResource(req, res, deps.svc.getById(id), "Issue not found");
  if (!issue) return;
  // Trusted /swarm: the composer sends it as a structured field; comment text is never read as a command.
  const swarmRequested = req.body.nativeCommand === ANTIGRAVITY_SWARM_COMMAND;
  const request = { deps, req, res, id, issue, swarmRequested };
  if (swarmRequested && !(await admitSwarmRequest(request))) return;
  if (issue.conversationAgentId && req.actor.type === "board") {
    await addChatMessage(request, issue.conversationAgentId);
    return;
  }
  const permitted = await permitComment(request);
  if (!permitted || (await answerResentComment(permitted))) return;
  const plan = await planComment(permitted);
  if (plan) await applyComment(plan);
}

export function registerAddIssueCommentRoute(router: Router, deps: AddCommentRouteDeps) {
  router.post(
    "/issues/:id/comments",
    // A /swarm request without a request text gets the route's documented refusal, not a validation error.
    (req, res, next) => validate(req.body?.nativeCommand === ANTIGRAVITY_SWARM_COMMAND ? addIssueSwarmCommentSchema : addIssueCommentSchema)(req, res, next),
    (req, res) => addComment(deps, req, res),
  );
}
