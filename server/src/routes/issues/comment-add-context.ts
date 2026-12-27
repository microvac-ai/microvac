import type { Request, Response } from "express";
import type { ExecutionWorkspace, IssueCommentPresentation } from "@paperclipai/shared";
import type { AddCommentRouteDeps, CommentAccessDecision, CommentIssue } from "./comment-add-deps.js";
import type { buildExecutionStageWakeup } from "./execution-stage-wakeup.js";
import type { RouteActor } from "./issue-activity.js";

export type AddCommentRequest = {
  deps: AddCommentRouteDeps;
  req: Request;
  res: Response;
  id: string;
  issue: CommentIssue;
  swarmRequested: boolean;
};

export type PermittedComment = AddCommentRequest & {
  access: CommentAccessDecision;
  authorizationReason: string;
};

/** A comment that passed all the gates, with what it does to the issue. */
export type CommentPlan = PermittedComment & {
  actor: RouteActor;
  presentation: IssueCommentPresentation | null;
  closedWorkspace: Pick<ExecutionWorkspace, "id"> | null;
  resumeRequested: boolean;
  movesToTodo: boolean;
  hasUnresolvedBlockers: boolean;
  scheduledRetryRunId: string | null;
  resumesScheduledRetry: boolean;
};

/** What the request did to the issue up to now. */
export type CommentState = {
  currentIssue: CommentIssue;
  issueBeforeDecision: CommentIssue;
  reopened: boolean;
  reopenFromStatus: string | null;
  retrySuperseded: boolean;
  cancelledRetryRunId: string | null;
  interruptedRunId: string | null;
  stageWakeup: ReturnType<typeof buildExecutionStageWakeup>;
};

export function userIdOf(actor: RouteActor): string | null {
  return actor.actorType === "user" ? actor.actorId : null;
}

export function resumeDetails(plan: Pick<CommentPlan, "resumeRequested">) {
  return plan.resumeRequested ? { resumeIntent: true, followUpRequested: true } : {};
}

export function supersededRetryDetails(plan: CommentPlan, state: CommentState) {
  if (!state.retrySuperseded) return {};
  return {
    scheduledRetrySupersededByComment: true,
    scheduledRetryRunId: plan.scheduledRetryRunId,
    ...(state.cancelledRetryRunId ? { cancelledScheduledRetryRunId: state.cancelledRetryRunId } : {}),
  };
}
