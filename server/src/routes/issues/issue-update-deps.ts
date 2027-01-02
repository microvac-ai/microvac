import type { Request, Response } from "express";
import type { Db } from "@paperclipai/db";
import type {
  IssueLockedStub,
  IssueRelationIssueSummary,
  IssueReviewPolicy,
  SourceTrustMetadata,
  SuccessfulRunHandoffState,
} from "@paperclipai/shared";
import type { HttpError } from "../../errors.js";
import type { companySkillService } from "../../services/index.js";
import type { CrossIssueInfluenceKind } from "../../services/cross-issue-influence-limit.js";
import type { ParentChainRow } from "../../services/issue-hierarchy.js";
import type { AddCommentRouteDeps, CommentAccessDecision } from "./comment-add-deps.js";
import type { ActiveIssueRun, CommentIssue } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";
import type { ActiveRecoveryAction, IssueRecoveryRouteDeps, LockedIssue } from "./recovery-route-deps.js";

type RelationEdges<T> = { blockedBy: T[]; blocks: T[] };
type ReferenceEdge<T> = { issue: T };
type DbOrTransaction = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
type AssignmentScope = {
  issueId?: string | null;
  projectId?: string | null;
  parentIssueId?: string | null;
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
};

/** What the update route needs from the issue routes. */
export type UpdateIssueRouteDeps = Pick<
  AddCommentRouteDeps,
  | "db"
  | "svc"
  | "heartbeat"
  | "issueReferencesSvc"
  | "externalObjectsSvc"
  | "resolveActiveIssueRun"
  | "operatorInterruptCancelOptions"
  | "commentWasCreatedByAssigneeRun"
  | "steerAutomaticGoalComment"
  | "flushIssuePostCommitActions"
  | "queueTaskWatchdogEvaluation"
  | "cancelScheduledRetrySupersededByComment"
  | "logExpiredRequestConfirmations"
  | "denyIssueWrite"
  | "assertBoardCommentNotPaused"
  | "assertExplicitResumeIntentAllowed"
  | "getClosedIssueExecutionWorkspace"
  | "reopenClosedIssueExecutionWorkspaceOrRespond"
  | "guardReopenedWorkspaceConsumption"
> &
  Pick<
    IssueRecoveryRouteDeps,
    | "access"
    | "agentsSvc"
    | "projectsSvc"
    | "recoveryActionsSvc"
    | "routinesSvc"
    | "decideIssueAccess"
    | "assertIssueReadAllowed"
    | "requireRecoverySourceMutationAuthority"
  > & {
  activeExecutionParticipantAgentId(issue: {
    executionState?: unknown;
  }): string | null | undefined;
  assertAgentIssueCommentAllowed(
    req: Request,
    res: Response,
    issue: {
      id: string;
      companyId: string;
      projectId: string | null;
      parentId: string | null;
      status: string;
      assigneeAgentId: string | null;
      assigneeUserId: string | null;
      identifier?: string | null;
    },
  ): Promise<false | CommentAccessDecision>;
  assertAgentIssueMutationAllowed(
    req: Request,
    res: Response,
    issue: {
      id: string;
      companyId: string;
      projectId: string | null;
      parentId: string | null;
      status: string;
      assigneeAgentId: string | null;
      assigneeUserId: string | null;
      reviewPolicy?: IssueReviewPolicy | null;
      identifier?: string | null;
    },
    options?: { allowVisibleIssueWrite?: boolean },
  ): Promise<boolean>;
  assertAgentMayLeaveBlocked(
    req: Request,
    res: Response,
    issue: { id: string; companyId: string; status: string },
    nextStatus: string,
  ): Promise<boolean>;
  assertAgentStatusChangeKeepsLiveRunBound(
    req: Request,
    issue: {
      id: string;
      companyId: string;
      identifier?: string | null;
      status: string;
      assigneeAgentId: string | null;
      checkoutRunId: string | null;
      executionRunId: string | null;
    },
    change: {
      requestedStatus: unknown;
      assigneeWillChange: boolean;
      stopsGoalOnCompletion: boolean;
      refreshLock: boolean;
    },
  ): Promise<{ executionRunId: string | null; checkoutRunId: string | null } | null>;
  assertCanAssignTasks(
    req: Request,
    companyId: string,
    assignmentScope?: AssignmentScope,
  ): Promise<void>;
  assertCrossIssueInfluenceWithinRunCap(
    req: Request,
    res: Response,
    issue: { id: string; identifier?: string | null; companyId: string },
    kind: CrossIssueInfluenceKind,
  ): Promise<boolean>;
  assertInReviewReviewPath(input: {
    existing: {
      conversationAgentId?: string | null;
      conversationUserId?: string | null;
      id: string;
      companyId: string;
      status: string;
      assigneeUserId?: string | null;
      assigneeAgentId?: string | null;
      executionState?: unknown;
      monitorNextCheckAt?: Date | null;
    };
    updateFields: Record<string, unknown>;
    actorType: "agent" | "user";
    actorId: string;
    actorAgentId?: string | null;
    actorRunId?: string | null;
    reviewInteractionId?: string;
  }): Promise<string | null>;
  assertIssueEnvironmentSelection(
    companyId: string,
    environmentId: string | null | undefined,
  ): Promise<void>;
  assertIssueWriteInfluenceAllowed(
    req: Request,
    res: Response,
    issue: CommentIssue,
  ): Promise<boolean>;
  assertLowTrustControlPlaneDenied(
    req: Request,
    res: Response,
    companyId: string,
    issue?: {
      companyId: string;
      projectId?: string | null;
      executionPolicy?: unknown;
    } | null,
  ): Promise<boolean>;
  assertMcpTaskParticipation(query: DbOrTransaction, issue: { id: string; companyId: string; checkoutRunId?: string | null; executionRunId?: string | null; status: string; executionState?: { status?: string } | null }): Promise<void>;
  assertNativeRunKeepsOwnExecutionLock(
    req: Request,
    issue: { companyId: string; status: string; parentId: string | null; assigneeAgentId: string | null; assigneeUserId: string | null; checkoutRunId: string | null; executionRunId: string | null; conversationAgentId?: string | null; conversationUserId?: string | null; executionState?: unknown },
    requestedStatus?: unknown,
    options?: { allowStageApproval?: boolean },
  ): Promise<"defer_final_status" | undefined>;
  companySkillsSvc: ReturnType<typeof companySkillService>;
  destroyReusableSandboxLeasesForTerminalIssue(issue: {
    id: string;
    companyId: string;
    status: string;
    executionWorkspaceId?: string | null;
  }): Promise<void>;
  directParentReportDisabledForIssue(issue: {
    companyId: string;
    projectId?: string | null;
    executionPolicy?: unknown;
    assigneeAgentId?: string | null;
    checkoutRunId?: string | null;
    executionRunId?: string | null;
  }): Promise<boolean>;
  loadRouteParentChain(companyId: string, parentId: string): Promise<ParentChainRow[]>;
  nativeRunStatusReportedByFinish(requestedStatus: unknown): HttpError;
  normalizeIssueAssigneeAgentReference(
    companyId: string,
    rawAssigneeAgentId: string | null | undefined,
    options?: { actorType?: string },
  ): Promise<string | null | undefined>;
  redactIssueReferenceEdges<
    T extends { outbound: ReferenceEdge<IssueRelationIssueSummary>[]; inbound: ReferenceEdge<IssueRelationIssueSummary>[] },
  >(
    req: Request,
    companyId: string,
    summary: T,
  ): Promise<{
    outbound: (T["outbound"][number] & ReferenceEdge<IssueRelationIssueSummary | IssueLockedStub>)[];
    inbound: (T["inbound"][number] & ReferenceEdge<IssueRelationIssueSummary | IssueLockedStub>)[];
  }>;
  redactIssueRelationEdges(
    req: Request,
    companyId: string,
    relations: RelationEdges<IssueRelationIssueSummary>,
  ): Promise<RelationEdges<IssueRelationIssueSummary | IssueLockedStub>>;
  resolveAssignmentProjectId(input: {
    companyId: string;
    projectId: string | null | undefined;
    parentIssueId?: string | null;
  }): Promise<string | null>;
  resolveManagedIssueForPrivacy(
    req: Request,
    res: Response,
    issue: CommentIssue & {
      privacyRootIssueId: string | null;
      responsibleUserId: string | null;
      createdByUserId: string | null;
    },
  ): Promise<unknown>;
  resolveQueuedOutgoingAssigneeRun(issue: {
    id: string;
    companyId: string;
    assigneeAgentId: string | null;
    executionRunId?: string | null;
  }): Promise<ActiveIssueRun | null>;
  requireRecoveryActionAuthority(
    req: Request,
    issue: { id: string; companyId: string; assigneeAgentId: string | null },
    action: ActiveRecoveryAction | null,
    input: { source: "issue_update" },
  ): Promise<boolean>;
  revalidateActiveSourceRecoveryAfterCommittedWrite(input: {
    issue: LockedIssue;
    trigger: "issue_update";
    actor: RouteActor;
    activeRecoveryAction?: ActiveRecoveryAction | null;
    statusChanged?: boolean;
    assigneeChanged?: boolean;
    blockersChanged?: boolean;
    executionPolicyChanged?: boolean;
    monitorChanged?: boolean;
    resumeRequested?: boolean;
    reopened?: boolean;
    blockedToTodoRecovery?: boolean;
  }): Promise<ActiveRecoveryAction | null>;
  sourceTrustForActorWrite(
    issue: {
      id: string;
      companyId: string;
      projectId?: string | null;
      executionPolicy?: unknown;
    },
    actor: RouteActor,
  ): Promise<SourceTrustMetadata | null>;
  stopRunnerGoalForOwnershipChange(input: {
    companyId: string;
    issueId: string;
    agentId: string;
  }): Promise<"pause" | "clear" | null>;
  listSuccessfulRunHandoffStates(
  db: Db,
  companyId: string,
  issueIds: string[],
  options?: { hydrateLiveness?: boolean },
): Promise<Map<string, SuccessfulRunHandoffState>>;
};
