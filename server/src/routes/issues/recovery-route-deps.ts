import type { Request, Response } from "express";
import type { Db, issues } from "@paperclipai/db";
import type { IssueWriteDenialCode } from "@paperclipai/shared";
import type { ChatChannelService } from "../../services/chat-channels.js";
import type { environmentRuntimeService } from "../../services/environment-runtime.js";
import type {
  accessService,
  agentService,
  heartbeatService,
  issueRecoveryActionService,
  issueService,
  projectService,
  routineService,
} from "../../services/index.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import type { RouteActor } from "./issue-activity.js";

type IssueService = ReturnType<typeof issueService>;
type RecoveryActionService = ReturnType<typeof issueRecoveryActionService>;
type AccessDecision = Awaited<ReturnType<ReturnType<typeof accessService>["decide"]>>;
export type RecoveryIssue = NonNullable<Awaited<ReturnType<IssueService["getById"]>>>;
export type ActiveRecoveryAction = NonNullable<
  Awaited<ReturnType<RecoveryActionService["getActiveForIssue"]>>
>;
/** The row that the transaction locks. It does not have the computed fields of `RecoveryIssue`. */
export type LockedIssue = typeof issues.$inferSelect;

/** What the recovery routes need from the issue routes. */
export type IssueRecoveryRouteDeps = {
  db: Db;
  svc: IssueService;
  opts: {
    chatRunRetries?: Pick<ChatChannelService, "prepareFailedChatRunRetry" | "processFailedChatRunRetry">;
  };
  access: ReturnType<typeof accessService>;
  heartbeat: ReturnType<typeof heartbeatService>;
  agentsSvc: ReturnType<typeof agentService>;
  projectsSvc: ReturnType<typeof projectService>;
  recoveryActionsSvc: RecoveryActionService;
  routinesSvc: ReturnType<typeof routineService>;
  environmentRuntime: ReturnType<typeof environmentRuntimeService>;
  enqueueRecoveryActionWakeup: ReturnType<typeof heartbeatService>["wakeup"];
  flushIssuePostCommitActions(actions: readonly IssuePostCommitAction[]): Promise<void>;
  getIssueById(req: Request, id: string): ReturnType<IssueService["getById"]>;
  revalidateActiveSourceRecoveryForRead(input: {
    issue: RecoveryIssue;
    trigger: "read_projection";
    actor: RouteActor;
  }): Promise<ActiveRecoveryAction | null>;
  decideIssueAccess(
    req: Request,
    issue: RecoveryIssue,
    action: "issue:comment" | "issue:read" | "issue:mutate",
  ): Promise<AccessDecision>;
  assertIssueReadAllowed(req: Request, res: Response, issue: RecoveryIssue): Promise<boolean>;
  assertLowTrustControlPlaneDenied(
    req: Request,
    res: Response,
    companyId: string,
    issue: RecoveryIssue,
  ): Promise<boolean>;
  assertCrossIssueInfluenceWithinRunCap(
    req: Request,
    res: Response,
    issue: RecoveryIssue,
    kind: "update",
  ): Promise<boolean>;
  issueWriteDenialCodeForDecision(decision: AccessDecision): IssueWriteDenialCode;
  denyIssueWrite(
    req: Request,
    res: Response,
    issue: RecoveryIssue,
    code: IssueWriteDenialCode,
  ): Promise<false>;
  requireAgentRunId(req: Request, res: Response): string | null;
  requireRecoveryActionAuthority(
    req: Request,
    issue: LockedIssue,
    action: ActiveRecoveryAction,
    input: { source: "issue_update" | "recovery_action_resolution" },
  ): Promise<unknown>;
  requireRecoverySourceMutationAuthority(req: Request, issue: LockedIssue): Promise<unknown>;
  assertSafeRecoveryHandBackGates(input: {
    req: Request;
    issue: LockedIssue;
    recoveryAction: ActiveRecoveryAction;
  }): Promise<unknown>;
  assertInReviewReviewPath(input: {
    existing: LockedIssue;
    updateFields: Record<string, unknown>;
    actorType: "agent" | "user";
    actorId: string;
    actorAgentId?: string | null;
    actorRunId?: string | null;
  }): Promise<unknown>;
  assertNativeRunKeepsOwnExecutionLock(
    req: Request,
    issue: LockedIssue,
    requestedStatus: unknown,
  ): Promise<unknown>;
  assertAgentStatusChangeKeepsLiveRunBound(
    req: Request,
    issue: LockedIssue,
    change: {
      requestedStatus: unknown;
      assigneeWillChange: boolean;
      stopsGoalOnCompletion: boolean;
      refreshLock: boolean;
    },
  ): Promise<unknown>;
};
