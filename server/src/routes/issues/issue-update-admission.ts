import type { ActiveIssueRun } from "./comment-route-deps.js";
import {
  assertRecoveryAllowsUpdate,
  assertResumeAllowed,
  assertReviewDecisionAllowed,
  assertStatusRestartAllowed,
  readRequestOptions,
} from "./issue-update-checks.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import { placeIssueUpdate, selectUpdateProject, type ParentPlacement } from "./issue-update-placement.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";
import {
  applyResume,
  assertBlockersAllowResume,
  assertWithinRunCap,
  interruptActiveRun,
  isAgentWork,
  planResume,
  type ResumePlan,
} from "./issue-update-resume.js";

/** An update that passed the checks on the request itself. */
export type AdmittedUpdate = {
  update: IssueUpdateRequest;
  placement: ParentPlacement;
  pullRequest: NonNullable<ReturnType<typeof readRequestOptions>>["pullRequest"];
  /** The change can decide a review, so the save checks the locked task again. */
  touchesReview: boolean;
  recovery: Awaited<ReturnType<typeof assertRecoveryAllowsUpdate>>;
  resume: ResumePlan;
  referencesBefore: Awaited<ReturnType<UpdateIssueRouteDeps["issueReferencesSvc"]["listIssueReferenceSummary"]>> | null;
  agentWork: boolean;
  closedWorkspace: Awaited<ReturnType<UpdateIssueRouteDeps["getClosedIssueExecutionWorkspace"]>>;
  interruptedRunId: string | null;
  /** The run to stop after the save, because the task is cancelled. */
  runToCancel: ActiveIssueRun | null;
};

export function changesText({ body }: IssueUpdateRequest) {
  return body.title !== undefined || body.description !== undefined;
}

/** Checks the request, then stops the run that its comment interrupts. Returns null when the request is answered. */
export async function admitIssueUpdate(
  deps: UpdateIssueRouteDeps,
  update: IssueUpdateRequest,
): Promise<AdmittedUpdate | null> {
  const { req, body, existing, fields } = update;
  const placement = await placeIssueUpdate(deps, update);
  if (!placement || !(await selectUpdateProject(deps, update))) return null;
  const options = readRequestOptions(update);
  if (!options) return null;
  await assertReviewDecisionAllowed(deps, update);
  // Read before a comment or a review stage can change the status to write.
  const cancels = req.actor.source !== "mcp_oauth" && existing.status !== "cancelled" && fields.status === "cancelled";
  const touchesReview =
    update.mcpParticipationChange || body.reviewPolicy !== undefined || ["done", "cancelled"].includes(fields.status);
  if (!(await assertResumeAllowed(deps, update))) return null;
  await deps.assertIssueEnvironmentSelection(existing.companyId, fields.executionWorkspaceSettings?.environmentId);
  const recovery = await assertRecoveryAllowsUpdate(deps, update);
  if (!(await assertStatusRestartAllowed(deps, update))) return null;
  const started = await startUpdate(deps, update);
  if (!started) return null;
  const runToCancel = cancels ? await deps.resolveActiveIssueRun(existing) : null;
  if (body.hiddenAt !== undefined) fields.hiddenAt = body.hiddenAt ? new Date(body.hiddenAt) : null;
  await applyResume(deps, update, started.resume);
  return { update, placement, pullRequest: options.pullRequest, touchesReview, recovery, runToCancel, ...started };
}

async function startUpdate(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest) {
  const { existing } = update;
  const resume = await planResume(deps, update);
  const referencesBefore = changesText(update)
    ? await deps.issueReferencesSvc.listIssueReferenceSummary(existing.id)
    : null;
  if (!(await assertBlockersAllowResume(deps, update, resume))) return null;
  const closedWorkspace = await deps.getClosedIssueExecutionWorkspace(existing);
  const agentWork = isAgentWork(update);
  if (!(await assertWithinRunCap(deps, update, agentWork))) return null;
  const interrupted = await interruptActiveRun(deps, update);
  return interrupted && { resume, referencesBefore, agentWork, closedWorkspace, interruptedRunId: interrupted.runId };
}
