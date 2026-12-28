import type { Request, Response } from "express";
import { forbidden, notFound } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../../services/index.js";
import {
  taskInterruptionPresentation,
  taskRetryRefusal,
} from "../../services/task-interruption-presentation.js";
import type { requestTaskRetry } from "../../services/task-retry.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import { assertIssueMutationAllowed, commandScope, findBoardIssue } from "./recovery-command.js";
import type { IssueRecoveryRouteDeps, RecoveryIssue } from "./recovery-route-deps.js";

/** How long a Retry answer waits for admission before it reports the saved request as accepted. */
const TASK_RETRY_ANSWER_ADMISSION_WAIT_MS = 5_000;

type AgentRetry = { companyId: string; agentId: string; runId: string };
type RetryReceipt = Awaited<ReturnType<typeof requestTaskRetry>>;
type Presentation = Awaited<ReturnType<typeof taskInterruptionPresentation>>;

export async function retryTask(deps: IssueRecoveryRouteDeps, req: Request, res: Response) {
  const agentRetry = await adoptRetryGrant(deps, req, res);
  if (agentRetry === false) return;
  const issue = await findBoardIssue(deps, req, res);
  if (!issue) return;
  await assertRetryAllowed(deps, req, issue, agentRetry);

  const { requestTaskRetry } = await import("../../services/task-retry.js");
  const receipt = await requestTaskRetry({ ...commandScope(deps, req, issue), ...req.body,
    actorId: getActorInfo(req).actorId, actorSource: req.actor.source,
    prepareChatRetry: deps.opts.chatRunRetries?.prepareFailedChatRunRetry });
  const scheduledRetry = await startScheduledRetry(deps, req, issue, receipt);
  const settledRequestId = await waitForAdmission(deps, issue, receipt);
  const presentation = await taskInterruptionPresentation(deps.db, issue);
  const refused = settledRequestId ? await readRefusal(deps, issue, settledRequestId, presentation) : null;
  res.status(receipt.accepted && !refused ? 202 : 200).json({ ...receipt,
    ...(refused ? { accepted: false, refused } : {}),
    ...(scheduledRetry ? { scheduledRetry: { outcome: scheduledRetry.outcome, message: scheduledRetry.message } } : {}),
    presentation });
  await continueAfterAnswer(deps, issue, receipt);
}

/**
 * An agent holding a board user's tasks:retry grant presses Retry as that
 * person, so the person's gates apply, within a per-task daily cap.
 * Changes `req.actor` to that person. Returns false when the answer is sent.
 */
async function adoptRetryGrant(deps: IssueRecoveryRouteDeps, req: Request, res: Response): Promise<AgentRetry | null | false> {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) return null;
  const { companyId, agentId } = req.actor;
  const { agentOwnsRun, agentTaskRetryActor } = await import("../../services/agent-task-retry.js");
  const grantor = await agentTaskRetryActor(deps.db, { companyId, agentId, runId: req.actor.runId });
  if (!grantor) return null;
  // The agent's own limits apply first: scoped keys never use the grant,
  // the run must be the agent's, and the agent's own issue:read and
  // issue:mutate checks (trust boundary, company policy, interaction
  // rules, and responsible-user ceiling) must pass. The grant lifts only
  // the board-only gate and task-assignee ownership rule.
  if (req.actor.keyScope && req.actor.keyScope.kind !== "standard")
    throw forbidden("Scoped credentials cannot use the Retry grant");
  const runId = deps.requireAgentRunId(req, res);
  if (!runId) return false;
  if (!(await agentOwnsRun(deps.db, { companyId, agentId, runId })))
    throw forbidden("Run does not belong to this agent");
  const own = await getAccessibleResource(req, res, deps.svc.getById(req.params.id as string), "Issue not found");
  if (!own || !(await deps.assertIssueReadAllowed(req, res, own))) return false;
  await assertIssueMutationAllowed(deps, req, own);
  req.actor = grantor;
  return { companyId, agentId, runId };
}

async function assertRetryAllowed(deps: IssueRecoveryRouteDeps, req: Request, issue: RecoveryIssue, agentRetry: AgentRetry | null) {
  if (agentRetry && issue.companyId !== agentRetry.companyId) throw notFound("Issue not found");
  await assertIssueMutationAllowed(deps, req, issue);
  if (agentRetry) {
    if (issue.conversationAgentId) throw forbidden("Only the conversation owner can retry a chat run");
    const { recordAgentTaskRetry } = await import("../../services/agent-task-retry.js");
    await recordAgentTaskRetry(deps.db, { issueId: issue.id, ...agentRetry, grantedByUserId: req.actor.userId!,
      idempotencyKey: req.body.idempotencyKey });
  }
  if (issue.conversationAgentId && (!req.actor.userId || req.actor.userId !== issue.conversationUserId))
    throw forbidden("Only the conversation owner can retry a chat run");
}

async function startScheduledRetry({ db, heartbeat }: IssueRecoveryRouteDeps, req: Request, issue: RecoveryIssue, receipt: RetryReceipt) {
  const scheduledRetryRunId = "scheduledRetryRunId" in receipt ? receipt.scheduledRetryRunId : undefined;
  if (!scheduledRetryRunId) return null;
  const { actorType, actorId } = getActorInfo(req);
  const retry = await heartbeat.retryScheduledRetryNow({ issueId: issue.id, actor: { actorType, actorId } });
  await logActivity(db, { companyId: issue.companyId, actorType, actorId,
    action: "issue.scheduled_retry_retry_now", entityType: "issue", entityId: issue.id,
    agentId: retry.scheduledRetry?.agentId ?? issue.assigneeAgentId ?? null,
    runId: retry.scheduledRetry?.runId ?? scheduledRetryRunId,
    details: { outcome: retry.outcome, message: retry.message, source: "task_retry" } });
  return retry;
}

/**
 * Admit a plain Retry before answering, so the answer never reports as
 * accepted a request that admission refused for a reason another click
 * cannot change. The receipt is already committed. Admission that waits
 * (for example on the agent's start lock) keeps running after the answer,
 * which then stays "accepted"; maintenance redelivers it after a crash.
 * Returns the request id when admission settled in time.
 */
async function waitForAdmission({ heartbeat }: IssueRecoveryRouteDeps, issue: RecoveryIssue, receipt: RetryReceipt) {
  const { requestId } = receipt;
  if (!receipt.accepted || !requestId || finalizeRunIdOf(receipt) || receipt.chatActionId) return null;
  const admitted = heartbeat.resumeTaskRetry(issue.companyId, requestId).then(() => true, err => {
    logger.warn({ err, issueId: issue.id }, "Task Retry remains queued");
    return false;
  });
  let timer: NodeJS.Timeout | undefined;
  const answeredInTime = await Promise.race([admitted, new Promise<false>(resolve => {
    timer = setTimeout(() => resolve(false), TASK_RETRY_ANSWER_ADMISSION_WAIT_MS);
    timer.unref?.();
  })]);
  if (timer) clearTimeout(timer);
  return answeredInTime ? requestId : null;
}

async function readRefusal({ db }: IssueRecoveryRouteDeps, issue: RecoveryIssue, requestId: string, presentation: Presentation) {
  try {
    return await taskRetryRefusal(db, issue.companyId, requestId, presentation);
  } catch (err) {
    logger.warn({ err, issueId: issue.id }, "Task Retry admission state could not be read");
    return null;
  }
}

function finalizeRunIdOf(receipt: RetryReceipt) {
  return "finalizeRunId" in receipt ? receipt.finalizeRunId : undefined;
}

async function continueAfterAnswer({ db, opts }: IssueRecoveryRouteDeps, issue: RecoveryIssue, receipt: RetryReceipt) {
  const runId = finalizeRunIdOf(receipt);
  if (runId) {
    // The saved result is applied again; no provider run starts. The
    // result-commit worker repeats this if the process stops first.
    const { refinalizeSavedNativeResult } = await import("../../services/native-runtime/exhausted-finalization-retry.js");
    void refinalizeSavedNativeResult(db, { companyId: issue.companyId, runId }).catch(err =>
      logger.warn({ err, issueId: issue.id, runId }, "Saved result finalization remains queued"));
  } else if (receipt.chatActionId) {
    void opts.chatRunRetries?.processFailedChatRunRetry(receipt.chatActionId).catch(err =>
      logger.warn({ err, issueId: issue.id }, "Connected task Retry remains queued"));
  }
}
