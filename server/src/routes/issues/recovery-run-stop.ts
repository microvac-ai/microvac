import type { Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { agentWakeupRequests } from "@paperclipai/db";
import { conflict } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../../services/index.js";
import { taskInterruptionPresentation } from "../../services/task-interruption-presentation.js";
import { getActorInfo } from "../authz.js";
import { findPermittedIssue } from "./recovery-command.js";
import type { IssueRecoveryRouteDeps, RecoveryIssue } from "./recovery-route-deps.js";

export async function confirmRunStopped(deps: IssueRecoveryRouteDeps, req: Request, res: Response) {
  const { db } = deps;
  const issue = await findPermittedIssue(deps, req, res, "runtime:confirm_owner_stop");
  if (!issue) return;
  const actor = getActorInfo(req);
  const receipt = await stopUnidentifiedRunner(deps, issue, req.body.runId, actor.actorId);
  await logActivity(db, { companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
    action: "issue.run_stop_confirmed", entityType: "issue", entityId: issue.id, runId: receipt.runId,
    details: { runId: receipt.runId, alreadyStopped: receipt.alreadyStopped, stopEvidence: req.body.stopEvidence } });
  const { promoteDeferredWorkIntents } = await import("../../services/work-intent-outbox.js");
  await db.transaction(tx => promoteDeferredWorkIntents(tx, { companyId: issue.companyId, trigger: "lock_released", issueId: issue.id }));
  await resumeParkedRetries(deps, issue);
  res.json({ ...receipt, presentation: await taskInterruptionPresentation(db, issue) });
}

async function stopUnidentifiedRunner({ db }: IssueRecoveryRouteDeps, issue: RecoveryIssue, runId: string, actorId: string) {
  const { confirmUnidentifiedLocalRunnerStopped, UnidentifiedRunnerStopRefusedError } = await import("../../services/native-local-process-stop.js");
  try {
    return await confirmUnidentifiedLocalRunnerStopped(db, { companyId: issue.companyId, issueId: issue.id, runId, actorId });
  } catch (error) {
    if (error instanceof UnidentifiedRunnerStopRefusedError) throw conflict(error.message, { code: error.code });
    throw error;
  }
}

async function resumeParkedRetries({ db, heartbeat }: IssueRecoveryRouteDeps, issue: RecoveryIssue) {
  const parked = await db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.companyId, issue.companyId), eq(agentWakeupRequests.status, "deferred_issue_execution"),
    eq(agentWakeupRequests.reason, "task_retry"), sql`${agentWakeupRequests.payload}->>'issueId' = ${issue.id}`));
  for (const wake of parked) {
    await heartbeat.resumeTaskRetry(issue.companyId, wake.id).catch(err =>
      logger.warn({ err, issueId: issue.id, requestId: wake.id }, "Task Retry remains queued after the stop was confirmed"));
  }
}
