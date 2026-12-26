import type { Request, Response } from "express";
import type { Db } from "@paperclipai/db";
import type {
  IssueThreadInteraction,
  IssueThreadInteractionCanonicalResolverPolicy,
  SuggestTasksInteraction,
} from "@paperclipai/shared";
import type {
  heartbeatService,
  issueService,
  issueThreadInteractionService,
} from "../../services/index.js";
import type {
  IssueThreadInteractionResolverAudienceDecision,
  IssueThreadInteractionResolverRestriction,
} from "../../services/issue-thread-interaction-resolution.js";
import type { questionResponseDeliveryService } from "../../services/question-response-delivery.js";
import type { createSecretProposalsService } from "../../services/secret-proposals.js";

type IssueService = ReturnType<typeof issueService>;
type InteractionActor = { agentId?: string | null; userId?: string | null };
export type InteractionIssue = NonNullable<Awaited<ReturnType<IssueService["getById"]>>>;

/** The resolver that passed every check, with the interaction as it was read. */
export type InteractionResolution = {
  interactionSvc: ReturnType<typeof issueThreadInteractionService>;
  current: IssueThreadInteraction;
  resolutionAuthorization: {
    decision: Extract<IssueThreadInteractionResolverAudienceDecision, { allowed: true }>;
    resolverPolicyRestriction:
      | IssueThreadInteractionCanonicalResolverPolicy
      | IssueThreadInteractionResolverRestriction
      | null;
  };
};

/** What the interaction routes need from the issue routes. */
export type IssueInteractionRouteDeps = {
  db: Db;
  svc: IssueService;
  heartbeat: ReturnType<typeof heartbeatService>;
  secretProposals: ReturnType<typeof createSecretProposalsService>;
  questionResponseDeliveries: ReturnType<typeof questionResponseDeliveryService>;
  opts: {
    declineToolActionRequest?: (input: {
      companyId: string;
      issueId?: string;
      interactionId?: string;
      actionRequestId: string;
      reason?: string;
      actor: InteractionActor;
    }) => Promise<unknown>;
    approveToolActionRequest?: (input: {
      rememberAction?: boolean;
      companyId: string;
      issueId: string;
      interactionId: string;
      actionRequestId: string;
      actor: InteractionActor;
    }) => Promise<unknown>;
    approveSecretProposal?: (input: {
      companyId: string;
      issueId: string;
      interactionId: string;
      proposalId: string;
      actor: InteractionActor;
    }) => Promise<unknown>;
  };
  getIssueById(req: Request, id: string): ReturnType<IssueService["getById"]>;
  assertLowTrustControlPlaneDenied(
    req: Request,
    res: Response,
    companyId: string,
    issue: InteractionIssue,
  ): Promise<boolean>;
  assertIssueReadAllowed(req: Request, res: Response, issue: InteractionIssue): Promise<boolean>;
  requireAgentRunId(req: Request, res: Response): string | null;
  assertAgentIssueMutationAllowed(
    req: Request,
    res: Response,
    issue: InteractionIssue,
    options?: { allowVisibleIssueWrite?: boolean },
  ): Promise<boolean>;
  getIssueThreadInteractionResolutionAuthorization(
    req: Request,
    res: Response,
    issue: InteractionIssue,
    interactionId: string,
    relayedHumanUserId?: string | null,
  ): Promise<InteractionResolution | false>;
  assertSuggestedTaskEffectsAllowed(
    req: Request,
    res: Response,
    issue: InteractionIssue,
    interaction: SuggestTasksInteraction,
    selectedClientKeys: string[] | undefined,
  ): Promise<boolean>;
  assertPendingReviewInteractionVerdictAllowed(
    req: Request,
    issue: InteractionIssue,
    interaction: IssueThreadInteraction,
  ): Promise<void>;
  assertIssueThreadInteractionWithdrawalAllowed(
    req: Request,
    res: Response,
    issue: InteractionIssue,
    interaction: IssueThreadInteraction,
  ): Promise<boolean>;
};
