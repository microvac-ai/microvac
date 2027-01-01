import type { Request, Response } from "express";
import type { Db } from "@paperclipai/db";
import type { createQueuedCommentQueue } from "../../modules/wake-queue/index.js";
import type { accessService, heartbeatService, issueReferenceService, issueService } from "../../services/index.js";
import type { decisionTrainingService } from "../../services/decision-training.js";
import type { documentAnnotationService } from "../../services/document-annotations.js";
import type { externalObjectService } from "../../services/external-objects.js";
import type { createRunSecretRedactionRegistry } from "../../services/run-secret-redaction.js";
import type { RouteActor } from "./issue-activity.js";

type IssueService = ReturnType<typeof issueService>;
type HeartbeatService = ReturnType<typeof heartbeatService>;
type AccessDecision = Awaited<ReturnType<ReturnType<typeof accessService>["decide"]>>;
export type CommentIssue = NonNullable<Awaited<ReturnType<IssueService["getById"]>>>;
export type StoredComment = NonNullable<Awaited<ReturnType<IssueService["getComment"]>>>;
export type ActiveIssueRun = NonNullable<
  Awaited<ReturnType<HeartbeatService["getRun"]>> | Awaited<ReturnType<HeartbeatService["getRunIssueControl"]>>
>;

/** What the comment routes need from the issue routes. */
export type IssueCommentRouteDeps = {
  db: Db;
  svc: IssueService;
  heartbeat: HeartbeatService;
  runRedactions: ReturnType<typeof createRunSecretRedactionRegistry>;
  documentAnnotationsSvc: ReturnType<typeof documentAnnotationService>;
  decisionTrainingSvc: ReturnType<typeof decisionTrainingService>;
  issueReferencesSvc: ReturnType<typeof issueReferenceService>;
  externalObjectsSvc: ReturnType<typeof externalObjectService>;
  queuedCommentQueue: ReturnType<typeof createQueuedCommentQueue>;
  readRecentComments(issue: CommentIssue): Promise<unknown>;
  getIssueById(req: Request, id: string): ReturnType<IssueService["getById"]>;
  decideIssueAccess(
    req: Request,
    issue: CommentIssue,
    action: "issue:comment" | "issue:read" | "issue:mutate",
  ): Promise<AccessDecision>;
  assertIssueReadAllowed(req: Request, res: Response, issue: CommentIssue): Promise<boolean>;
  assertAgentIssueMutationAllowed(req: Request, res: Response, issue: CommentIssue): Promise<boolean>;
  resolveActiveIssueRun(
    issue: { id: string; assigneeAgentId: string | null; executionRunId?: string | null },
    options?: { queueStateOnly: true },
  ): Promise<ActiveIssueRun | null>;
  operatorInterruptCancelOptions(input: {
    issueId: string;
    actor: RouteActor;
  }): NonNullable<Parameters<HeartbeatService["cancelRun"]>[2]> & { resultJson: Record<string, unknown> };
};
