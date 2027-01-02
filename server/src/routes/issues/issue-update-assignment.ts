import { conflict } from "../../errors.js";
import { hasQueuedInteractionResponse } from "../../services/queued-interaction-response.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";

export type Assignment = {
  agentId: string | null;
  userId: string | null;
  changes: boolean;
  /** The run that holds the task, when the save must find the same one. */
  executionLock: Awaited<ReturnType<UpdateIssueRouteDeps["assertAgentStatusChangeKeepsLiveRunBound"]>>;
};

/** The saved value when the update does not name another one. */
export function orExisting<Value>(requested: Value | undefined, existing: Value): Value {
  return requested === undefined ? existing : requested;
}

/** Finds who owns the task after the update, and checks that the actor may choose them. */
export async function planAssignment(
  deps: UpdateIssueRouteDeps,
  update: IssueUpdateRequest,
  plannedParentId: string | null | undefined,
  controlledByReview: boolean,
): Promise<Assignment> {
  const { req, existing, fields } = update;
  const agentId = orExisting<string | null>(fields.assigneeAgentId, existing.assigneeAgentId);
  const userId = orExisting<string | null>(fields.assigneeUserId, existing.assigneeUserId);
  const changes = agentId !== existing.assigneeAgentId || userId !== existing.assigneeUserId;
  const executionLock = await deps.assertAgentStatusChangeKeepsLiveRunBound(req, existing, {
    requestedStatus: fields.status,
    assigneeWillChange: changes,
    stopsGoalOnCompletion: true,
    refreshLock: true,
  });
  const assignment = { agentId, userId, changes, executionLock };
  if (!changes) return assignment;
  await assertNoQueuedResponse(deps, update);
  if (!controlledByReview && !returnsToCreator(update, assignment)) {
    await assertMayAssign(deps, update, assignment, plannedParentId);
  }
  return assignment;
}

/** An agent keeps the task when the user already answered: its next run reads the answer. */
async function assertNoQueuedResponse({ db }: UpdateIssueRouteDeps, { existing, fields, actor }: IssueUpdateRequest) {
  const { assigneeAgentId } = existing;
  const leavesForReview =
    actor.actorType === "agent" && assigneeAgentId === actor.agentId && fields.status === "in_review";
  if (!leavesForReview || !assigneeAgentId) return;
  if (!(await hasQueuedInteractionResponse(db, existing.companyId, existing.id, assigneeAgentId))) return;
  throw conflict(
    "The user already responded. Keep the current assignee so the queued response can continue after this run.",
    { code: "interaction_response_queued" },
  );
}

/** An agent may always give its task back to the user who created it. */
function returnsToCreator({ req, existing }: IssueUpdateRequest, { agentId, userId }: Assignment) {
  const ownsTask =
    req.actor.type === "agent" && !!req.actor.agentId && existing.assigneeAgentId === req.actor.agentId;
  return ownsTask && agentId === null && !!existing.createdByUserId && userId === existing.createdByUserId;
}

async function assertMayAssign(
  { assertCanAssignTasks, resolveAssignmentProjectId }: UpdateIssueRouteDeps,
  { req, existing, fields }: IssueUpdateRequest,
  { agentId, userId }: Assignment,
  plannedParentId: string | null | undefined,
) {
  const parentIssueId = orExisting(plannedParentId, existing.parentId);
  await assertCanAssignTasks(req, existing.companyId, {
    issueId: existing.id,
    projectId: await resolveAssignmentProjectId({
      companyId: existing.companyId,
      projectId: orExisting(fields.projectId, existing.projectId),
      parentIssueId,
    }),
    parentIssueId,
    assigneeAgentId: agentId,
    assigneeUserId: userId,
  });
}
