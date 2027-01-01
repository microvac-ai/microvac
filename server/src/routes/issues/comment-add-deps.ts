import type { Request, Response } from "express";
import type { ExecutionWorkspace, IssueCommentPresentation, IssueWriteDenialCode, SourceTrustMetadata } from "@paperclipai/shared";
import type { createAutomaticGoalCommentSteering } from "../../modules/wake-queue/index.js";
import type { accessService } from "../../services/index.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import type { CommentIssue, IssueCommentRouteDeps } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";

type AccessDecision = Awaited<ReturnType<ReturnType<typeof accessService>["decide"]>>;
/** `true` is a board user. An agent has the decision that permits its comment. */
export type CommentAccessDecision = true | AccessDecision;

/** What the add-comment route needs from the issue routes. */
export type AddCommentRouteDeps = Pick<
  IssueCommentRouteDeps,
  | "db"
  | "svc"
  | "heartbeat"
  | "issueReferencesSvc"
  | "externalObjectsSvc"
  | "resolveActiveIssueRun"
  | "operatorInterruptCancelOptions"
> & {
  commentWasCreatedByAssigneeRun(
    comment: { companyId: string; createdByRunId?: string | null },
    assigneeAgentId: string | null | undefined,
  ): Promise<boolean>;
  steerAutomaticGoalComment: ReturnType<typeof createAutomaticGoalCommentSteering>;
  flushIssuePostCommitActions(actions: readonly IssuePostCommitAction[]): Promise<void>;
  queueTaskWatchdogEvaluation(issue: CommentIssue, runId?: string | null): Promise<void>;
  sourceTrustForActorWrite(issue: CommentIssue, actor: RouteActor): Promise<SourceTrustMetadata | null>;
  assertCrossIssueInfluenceWithinRunCap(
    req: Request,
    res: Response,
    issue: CommentIssue,
    kind: "comment",
  ): Promise<boolean>;
  cancelScheduledRetrySupersededByComment(input: {
    scheduledRetryRunId: string | null | undefined;
    issue: CommentIssue;
    actor: RouteActor;
  }): Promise<string | null>;
  revalidateActiveSourceRecoveryAfterCommittedWrite(input: {
    issue: CommentIssue;
    trigger: "comment";
    actor: RouteActor;
    statusChanged: boolean;
    resumeRequested: boolean;
    reopened: boolean;
    blockedToTodoRecovery: boolean;
  }): Promise<unknown>;
  logExpiredRequestConfirmations(input: {
    issue: CommentIssue;
    interactions: Array<{ id: string; kind: string; status: string; result?: unknown }>;
    actor: RouteActor;
    source: string;
  }): Promise<void>;
  denyIssueWrite(req: Request, res: Response, issue: CommentIssue, code: IssueWriteDenialCode): Promise<false>;
  assertAgentIssueCommentAllowed(
    req: Request,
    res: Response,
    issue: CommentIssue,
  ): Promise<false | CommentAccessDecision>;
  isIssueMentionGrantDecision(decision: CommentAccessDecision): boolean;
  isDirectParentReportDecision(decision: CommentAccessDecision): boolean;
  isDefaultOpenIssueWriteDecision(decision: CommentAccessDecision): boolean;
  assertAgentIssueMutationAllowed(
    req: Request,
    res: Response,
    issue: CommentIssue,
    options: { allowVisibleIssueWrite: true },
  ): Promise<boolean>;
  deriveRecoveryCommentPresentation(
    req: Request,
    companyId: string,
    body: string,
  ): Promise<IssueCommentPresentation | null>;
  assertStructuredCommentFieldsAllowed(
    req: Request,
    res: Response,
    input: { presentation?: unknown; metadata?: unknown },
  ): boolean;
  assertBoardCommentNotPaused(req: Request, res: Response, issue: CommentIssue): Promise<boolean>;
  assertAgentMayLeaveBlocked(req: Request, res: Response, issue: CommentIssue, nextStatus: "todo"): Promise<boolean>;
  assertExplicitResumeIntentAllowed(
    req: Request,
    res: Response,
    issue: CommentIssue,
    options?: { resumeIntent?: boolean },
  ): Promise<boolean>;
  getClosedIssueExecutionWorkspace(issue: CommentIssue): Promise<Pick<ExecutionWorkspace, "id"> | null>;
  reopenClosedIssueExecutionWorkspaceOrRespond(
    req: Request,
    res: Response,
    issue: CommentIssue,
    workspace: Pick<ExecutionWorkspace, "id">,
    options: { deferForOtherTask: true },
  ): Promise<{ outcome: "reopened" | "already-open" | "deferred"; generation: number | null } | null>;
  guardReopenedWorkspaceConsumption(input: {
    req: Request;
    res: Response;
    issue: CommentIssue;
    workspace: Pick<ExecutionWorkspace, "id"> | null;
    generation: number | null;
    finalIssueStatus: () => string | null | undefined;
  }): void;
  destroyReusableSandboxLeasesForTerminalIssue(issue: CommentIssue): Promise<void>;
};
export type { CommentIssue };
export type AddedComment = Awaited<ReturnType<AddCommentRouteDeps["svc"]["addComment"]>>;
