import type { Request, Response } from "express";
import { conflict, unprocessable } from "../../errors.js";
import { assertAgentRunSettingsAllowed } from "../../microvac/run-settings-policy.js";
import { assertAgentInteraction } from "../../services/agent-interaction-policy.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import { assertNoAgentHostWorkspaceCommandMutation, collectIssueWorkspaceCommandPaths } from "../workspace-command-authz.js";
import { auditAgentIssueCommentAttributionSpoof, issueWriteAuthorizationReason } from "./comment-attribution.js";
import type { CommentIssue } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";
import { assertActorMayWriteIssueScope } from "./issue-scope.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import { readNonEmptyString } from "./json-values.js";

/** The validated body of the request. */
type Body = Request["body"];

type AuthorizedUpdate = {
  existing: CommentIssue;
  nativeStageApproval: Awaited<ReturnType<UpdateIssueRouteDeps["assertNativeRunKeepsOwnExecutionLock"]>>;
  /** An MCP client changes who works on the task, its status or its place. */
  mcpParticipationChange: boolean;
  authorizationReason: ReturnType<typeof issueWriteAuthorizationReason>;
};

/** One request to update a task, after the access checks. */
export type IssueUpdateRequest = AuthorizedUpdate & {
  /** The id from the request path. */
  id: string;
  req: Request;
  res: Response;
  actor: RouteActor;
  body: Body;
  commentBody: string | undefined;
  /** `undefined` when the request does not name an assignee. */
  assigneeAgentId: string | null | undefined;
  blockerIds: string[] | null;
  previousRelations: Awaited<ReturnType<UpdateIssueRouteDeps["svc"]["getRelationSummaries"]>> | null;
  /** The columns to write. The next steps add to it and remove from it. */
  fields: Body;
};

const MCP_PARTICIPATION_FIELDS = [
  "status",
  "assigneeAgentId",
  "assigneeUserId",
  "blockedByIssueIds",
  "parentId",
  "projectId",
];
const COMMENT_ONLY_FIELDS = ["comment", "commentClientRequestId", "attachmentIds", "onBehalfOfUserId"];

/** True when the body has a field that is not in the list. */
export function hasOtherFields(body: Body, allowed: string[]) {
  return Object.keys(body).some((key) => !allowed.includes(key));
}

/** Reads the task and checks that the actor may update it. Returns null when the request is answered. */
export async function openIssueUpdate(
  deps: UpdateIssueRouteDeps,
  req: Request,
  res: Response,
): Promise<IssueUpdateRequest | null> {
  const { body } = req;
  const authorized = await authorizeIssueUpdate(deps, req, res);
  if (!authorized) return null;
  const { existing } = authorized;
  const assigneeAgentId = await deps.normalizeIssueAssigneeAgentReference(existing.companyId, body.assigneeAgentId, {
    actorType: req.actor.type,
  });
  const blockerIds: string[] | null = Array.isArray(body.blockedByIssueIds) ? body.blockedByIssueIds : null;
  const previousRelations = blockerIds ? await deps.svc.getRelationSummaries(existing.id) : null;
  const update: IssueUpdateRequest = {
    ...authorized,
    id: req.params.id as string,
    req,
    res,
    actor: getActorInfo(req),
    body,
    commentBody: body.comment,
    assigneeAgentId,
    blockerIds,
    previousRelations,
    fields: columnsOf(body),
  };
  await assertTextsAllowed(deps, update);
  return update;
}

/** The part of the body that is saved as it is. */
function columnsOf(body: Body): Body {
  const {
    comment: _comment,
    commentClientRequestId: _commentClientRequestId,
    attachmentIds: _attachmentIds,
    reviewInteractionId: _reviewInteractionId,
    reviewRequest: _reviewRequest,
    reopen: _reopen,
    resume: _resume,
    interrupt: _interrupt,
    deferWakeForGoal: _deferWakeForGoal,
    hiddenAt: _hiddenAt,
    expectedExecutionPolicy: _expectedExecutionPolicy,
    expectedStatusVersion: _expectedStatusVersion,
    onBehalfOfUserId: _onBehalfOfUserId,
    pullRequestUrl: _pullRequestUrl,
    reactivateProject: _reactivateProject,
    ...columns
  } = body;
  return columns;
}

async function authorizeIssueUpdate(
  deps: UpdateIssueRouteDeps,
  req: Request,
  res: Response,
): Promise<AuthorizedUpdate | null> {
  const { body } = req;
  assertSnapshotUpdateIsPolicyOnly(body);
  const existing = await getAccessibleResource(req, res, deps.svc.getById(req.params.id as string), "Issue not found");
  if (!existing || !(await deps.assertIssueReadAllowed(req, res, existing))) return null;
  const nativeStageApproval = await deps.assertNativeRunKeepsOwnExecutionLock(req, existing, body.status, {
    allowStageApproval: true,
  });
  assertPromotionIsCurrent(body, existing);
  if (!(await assertParentReadable(deps, req, res, existing))) return null;
  if (!(await assertVisibilityChangeAllowed(deps, req, res, existing))) return null;
  assertActorMayWriteIssueScope(req, body.scope, existing.scope);
  // MCP task changes cannot stop a run or implicitly decide a pending review.
  const mcpParticipationChange =
    req.actor.source === "mcp_oauth" && MCP_PARTICIPATION_FIELDS.some((key) => body[key] !== undefined);
  if (mcpParticipationChange) await deps.assertMcpTaskParticipation(deps.db, existing);
  await assertRunSettingsAllowed(req, existing);
  if (await refuseAttributionSpoof(deps, req, res, existing)) return null;
  const authorizationReason = await authorizeWrite(deps, req, res, existing);
  return authorizationReason && { existing, nativeStageApproval, mcpParticipationChange, ...authorizationReason };
}

/**
 * Snapshot-guarded writes are policy-only. Do not admit task-control
 * actions that can stop execution before the service takes its row lock.
 */
function assertSnapshotUpdateIsPolicyOnly(body: Body) {
  if (body.expectedExecutionPolicy === undefined) return;
  if (body.executionPolicy === undefined || hasOtherFields(body, ["executionPolicy", "expectedExecutionPolicy"])) {
    throw unprocessable("expectedExecutionPolicy requires a policy-only update");
  }
}

function assertPromotionIsCurrent({ expectedStatusVersion }: Body, existing: CommentIssue) {
  if (expectedStatusVersion === undefined) return;
  if (existing.statusVersion === expectedStatusVersion && existing.status === "backlog") return;
  throw conflict("The task status or assignment changed. Read the task again before starting work.", {
    code: "issue_status_version_changed",
  });
}

async function assertParentReadable(
  { svc, assertIssueReadAllowed }: UpdateIssueRouteDeps,
  req: Request,
  res: Response,
  existing: CommentIssue,
) {
  if (!req.body.parentId) return true;
  const parent = await svc.getById(req.body.parentId);
  if (parent && parent.companyId === existing.companyId && (await assertIssueReadAllowed(req, res, parent))) return true;
  if (!res.headersSent) res.status(404).json({ error: "Parent issue not found" });
  return false;
}

/** An authorized agent may restrict a task; widening access remains an owner/admin action. */
async function assertVisibilityChangeAllowed(
  { resolveManagedIssueForPrivacy }: UpdateIssueRouteDeps,
  req: Request,
  res: Response,
  existing: CommentIssue,
) {
  const { visibility } = req.body;
  if (visibility === undefined || (req.actor.type === "agent" && visibility === "private")) return true;
  return Boolean(await resolveManagedIssueForPrivacy(req, res, existing));
}

async function assertRunSettingsAllowed(req: Request, existing: CommentIssue) {
  const { assigneeAdapterOverrides, assigneeAgentId } = req.body;
  assertNoAgentHostWorkspaceCommandMutation(req, collectIssueWorkspaceCommandPaths(req.body));
  await assertAgentRunSettingsAllowed(
    req,
    existing.companyId,
    assigneeAdapterOverrides,
    assigneeAgentId !== undefined ? assigneeAgentId : existing.assigneeAgentId,
  );
}

/** An agent may not write in the name of a user. Returns true when the request is refused. */
async function refuseAttributionSpoof(
  { db, denyIssueWrite }: UpdateIssueRouteDeps,
  req: Request,
  res: Response,
  existing: CommentIssue,
) {
  if (req.actor.type !== "agent" || req.body.onBehalfOfUserId == null) return false;
  await auditAgentIssueCommentAttributionSpoof({
    db,
    req,
    issue: existing,
    surface: "issue.patch.comment",
    requestedValue: readNonEmptyString(req.body.onBehalfOfUserId),
  });
  await denyIssueWrite(req, res, existing, "issue_write_attribution_spoof_rejected");
  return true;
}

/** Checks the right to write. Returns null when the request is answered. */
async function authorizeWrite(deps: UpdateIssueRouteDeps, req: Request, res: Response, existing: CommentIssue) {
  const { body } = req;
  const commentOnly = Boolean(body.comment) && !hasOtherFields(body, COMMENT_ONLY_FIELDS);
  const allowed = commentOnly
    ? await deps.assertAgentIssueCommentAllowed(req, res, existing)
    : await deps.assertAgentIssueMutationAllowed(req, res, existing, { allowVisibleIssueWrite: true });
  if (!allowed) return null;
  if (body.comment && !(await deps.assertBoardCommentNotPaused(req, res, existing))) return null;
  const decision =
    req.actor.type === "agent"
      ? await deps.decideIssueAccess(req, existing, commentOnly ? "issue:comment" : "issue:mutate")
      : true;
  return { authorizationReason: issueWriteAuthorizationReason(req, decision) };
}

/** Checks the comment of an agent, and the agents that the new title and description mention. */
async function assertTextsAllowed({ db }: UpdateIssueRouteDeps, update: IssueUpdateRequest) {
  const { req, existing, commentBody, fields } = update;
  const target = { companyId: existing.companyId, issueId: existing.id };
  const actorAgentId = req.actor.type === "agent" ? req.actor.agentId : null;
  if (commentBody && req.actor.type === "agent") {
    await assertAgentInteraction(db, { ...target, actorAgentId, operation: "comment", texts: [commentBody] });
  }
  const texts: string[] = [];
  if (fields.title !== undefined && fields.title !== existing.title) texts.push(fields.title);
  if (fields.description !== undefined && fields.description !== existing.description) {
    texts.push(fields.description ?? "");
  }
  await assertAgentInteraction(db, { ...target, actorAgentId, operation: "mention", texts });
}
