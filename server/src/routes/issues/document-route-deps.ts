import type { Request, Response } from "express";
import type { Db, issues } from "@paperclipai/db";
import type { externalObjectService } from "../../services/external-objects.js";
import type {
  documentAnnotationService,
  documentService,
  heartbeatService,
  issueReferenceService,
  issueService,
} from "../../services/index.js";
import type { resolveActorSourceTrustForIssue } from "../../services/source-trust.js";
import type { getActorInfo } from "../authz.js";

export type IssueRow = typeof issues.$inferSelect;
type Actor = ReturnType<typeof getActorInfo>;
type IssueService = ReturnType<typeof issueService>;

/** What the document and annotation routes need from the issue routes. */
export type IssueDocumentRouteDeps = {
  db: Db;
  svc: IssueService;
  documentsSvc: ReturnType<typeof documentService>;
  documentAnnotationsSvc: ReturnType<typeof documentAnnotationService>;
  issueReferencesSvc: ReturnType<typeof issueReferenceService>;
  externalObjectsSvc: ReturnType<typeof externalObjectService>;
  heartbeat: ReturnType<typeof heartbeatService>;
  getIssueById(req: Request, id: string): ReturnType<IssueService["getById"]>;
  assertIssueReadAllowed(req: Request, res: Response, issue: IssueRow): Promise<boolean>;
  assertAgentIssueMutationAllowed(
    req: Request,
    res: Response,
    issue: IssueRow,
    options?: { allowVisibleIssueWrite?: boolean },
  ): Promise<boolean>;
  assertDeliverableMutationAllowedByRunContext(req: Request, res: Response, issue: IssueRow): Promise<boolean>;
  sourceTrustForActorWrite(issue: IssueRow, actor: Actor): ReturnType<typeof resolveActorSourceTrustForIssue>;
  recordAgentChildTaskRead(db: Db, req: Request, issue: IssueRow): Promise<void>;
  logExpiredRequestConfirmations(input: {
    issue: IssueRow;
    interactions: Array<{ id: string; kind: string; status: string; result?: unknown }>;
    actor: Actor;
    source: string;
  }): Promise<void>;
  queueExpiredInteractionReviewPathRecovery(input: {
    issue: IssueRow;
    interactions: Array<{ id: string }>;
    actor: Actor;
    source: string;
  }): Promise<unknown>;
  revalidateActiveSourceRecoveryAfterCommittedWrite(input: {
    issue: IssueRow;
    trigger: "document";
    actor: Actor;
    documentChanged: boolean;
  }): Promise<unknown>;
};
