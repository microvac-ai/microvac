import type { Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { issues as issueRows, type Db } from "@paperclipai/db";
import { forbidden, notFound } from "../../errors.js";
import { authorizationDeniedDetails } from "../../services/authorization.js";
import { prepareRestrictedWorkspaceRetry } from "../../services/restricted-workspace-retry.js";
import { assertBoard, getAccessibleResource, getActorInfo } from "../authz.js";
import { selectRecoveryAction } from "./recovery-active-action.js";
import { repairWorkspaceBranch } from "./recovery-branch-repair.js";
import {
  isControllerContainment,
  prepareChatRetry,
  recordReconciliation,
  validateReconciliation,
} from "./recovery-reconciliation.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import { runResolutionEffects, type RecoveryResolution } from "./recovery-resolve-effects.js";
import {
  assertCauseAllowsOutcome,
  assertControllerHoldReviewed,
  assertOwnerRetryAllowed,
} from "./recovery-resolve-gates.js";
import type { ActiveRecoveryAction, IssueRecoveryRouteDeps, RecoveryIssue } from "./recovery-route-deps.js";
import { applySourceStatus, type PostCommitWork } from "./recovery-source-status.js";
import { recordWorkspaceRepair } from "./recovery-workspace-repair.js";

type ResolveBody = RecoveryResolveContext["body"];

export async function resolveRecoveryAction(deps: IssueRecoveryRouteDeps, req: Request, res: Response) {
  const existing = await getAccessibleResource(req, res, deps.svc.getById(req.params.id as string), "Issue not found");
  if (!existing) return;
  if (!(await assertIssueAccess(deps, req, res, existing))) return;
  const body: ResolveBody = req.body;
  await assertOutcomeAllowed(deps, req, body, existing.companyId);

  const actor = getActorInfo(req);
  const postCommit: PostCommitWork = { publications: [], issueActions: [] };
  const result = await deps.db.transaction(async (tx): Promise<RecoveryResolution> => {
    const lockedIssue = await tx
      .select()
      .from(issueRows)
      .where(and(eq(issueRows.companyId, existing.companyId), eq(issueRows.id, existing.id)))
      .for("update")
      .then((rows) => rows[0] ?? null);
    if (!lockedIssue) throw notFound("Issue not found");
    return resolveLockedIssue({ deps, req, tx, body, actor, lockedIssue }, postCommit);
  });
  if (!result.replayed) await runResolutionEffects({ deps, body, actor, existing, result }, postCommit);
  res.json({ issue: await issueForAnswer(deps, result), recoveryAction: result.recoveryAction });
}

async function assertIssueAccess(deps: IssueRecoveryRouteDeps, req: Request, res: Response, issue: RecoveryIssue) {
  if (!(await deps.assertIssueReadAllowed(req, res, issue))) return false;
  if (await deps.assertLowTrustControlPlaneDenied(req, res, issue.companyId, issue)) return false;
  if (req.actor.type !== "agent") return true;
  const decision = await deps.decideIssueAccess(req, issue, "issue:mutate");
  if (!decision.allowed) {
    await deps.denyIssueWrite(req, res, issue, deps.issueWriteDenialCodeForDecision(decision));
    return false;
  }
  if (!deps.requireAgentRunId(req, res)) return false;
  return deps.assertCrossIssueInfluenceWithinRunCap(req, res, issue, "update");
}

async function assertOutcomeAllowed(deps: IssueRecoveryRouteDeps, req: Request, body: ResolveBody, companyId: string) {
  const { outcome, workspaceBaseRef, executionReconciliation: reconciliation } = body;
  if (outcome === "false_positive" || outcome === "cancelled") assertBoard(req);
  if (workspaceBaseRef) await assertBoardPermission(deps, req, "runtime:manage", companyId);
  if (reconciliation?.controllerStopped !== undefined || reconciliation?.controllerAuthorityDigest !== undefined) {
    await assertBoardPermission(deps, req, "runtime:confirm_owner_stop", companyId);
  }
}

async function assertBoardPermission(
  { access }: IssueRecoveryRouteDeps,
  req: Request,
  action: "runtime:manage" | "runtime:confirm_owner_stop",
  companyId: string,
) {
  assertBoard(req);
  const decision = await access.decide({ actor: req.actor, action, resource: { type: "company", companyId } });
  if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
}

/** The order of these steps is part of the contract: the first refusal is the answer. */
async function resolveLockedIssue(
  context: RecoveryResolveContext,
  postCommit: PostCommitWork,
): Promise<RecoveryResolution> {
  const { deps, req, tx, body, lockedIssue } = context;
  const repaired = await recordWorkspaceRepair(context);
  if (repaired) return repaired;
  const { active, settled } = await selectRecoveryAction(context);
  if (settled) return { issue: lockedIssue, recoveryAction: settled, replayed: true };

  assertControllerHoldReviewed(active, body.executionReconciliation);
  const workspaceRetry = body.outcome === "restored" && body.sourceIssueStatus === "todo"
    ? await prepareRestrictedWorkspaceRetry(tx as unknown as Db, lockedIssue, active)
    : null;
  if (workspaceRetry) assertBoard(req);
  const repairedWorkspaceSettings = await repairWorkspaceBranch(context, active);
  assertCauseAllowsOutcome(active, body.outcome);
  await assertOwnerRetryAllowed(context, active, workspaceRetry);
  await validateReconciliation(context, active, workspaceRetry);
  const chatRetry = await prepareChatRetry(context, active);
  await recordReconciliation(context, active, chatRetry);
  const issue = await applySourceStatus(context, { active, workspaceRetry, repairedWorkspaceSettings, postCommit });

  const recoveryAction = await deps.recoveryActionsSvc.resolveActiveForIssue(
    {
      companyId: lockedIssue.companyId,
      sourceIssueId: lockedIssue.id,
      actionId: active.id,
      status: body.outcome === "cancelled" ? "cancelled" : "resolved",
      outcome: recordedOutcome(body, active, issue),
      resolutionNote: body.resolutionNote ?? null,
    },
    tx,
  );
  if (!recoveryAction) throw notFound("Active recovery action not found");
  return { issue, recoveryAction, chatRetry };
}

function recordedOutcome(
  body: ResolveBody,
  active: ActiveRecoveryAction,
  issue: { status: string; assigneeAgentId: string | null },
) {
  if (isControllerContainment(body)) return "restored";
  if (body.outcome !== "restored") return body.outcome;
  if (issue.status === "done") return "owner_completed";
  const handedBack = issue.status === "todo" && active.returnOwnerAgentId != null
    && issue.assigneeAgentId === active.returnOwnerAgentId;
  return handedBack ? "handed_back" : body.outcome;
}

async function issueForAnswer({ recoveryActionsSvc }: IssueRecoveryRouteDeps, result: RecoveryResolution) {
  const { issue, workspaceRepairOnly, replayed } = result;
  if (workspaceRepairOnly) {
    return { ...issue, activeRecoveryAction: await recoveryActionsSvc.getActiveForIssue(issue.companyId, issue.id) };
  }
  return replayed ? issue : { ...issue, activeRecoveryAction: null };
}
