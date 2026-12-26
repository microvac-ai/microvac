import { and, eq } from "drizzle-orm";
import { chatConversations, chatEndpoints, type Db } from "@paperclipai/db";
import { isUuidLike, requiresExecutionReconciliation } from "@paperclipai/shared";
import { conflict, forbidden } from "../../errors.js";
import { authorizationDeniedDetails } from "../../services/authorization.js";
import {
  markExecutionReconciliation,
  validateExecutionReconciliation,
} from "../../services/execution-recovery-resolution.js";
import { assertBoard } from "../authz.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import type { WorkspaceRetry } from "./recovery-resolve-gates.js";
import type { ActiveRecoveryAction } from "./recovery-route-deps.js";

type ChatRetry = { actionId: string; issueId: string };

/** Containment only records that the original execution stopped. It starts no work. */
export function isControllerContainment({ executionReconciliation }: RecoveryResolveContext["body"]) {
  return executionReconciliation?.controllerStopped === true
    || executionReconciliation?.controllerAuthorityDigest !== undefined;
}

export async function validateReconciliation(
  context: RecoveryResolveContext,
  active: ActiveRecoveryAction,
  workspaceRetry: WorkspaceRetry,
) {
  const { req, tx, body, lockedIssue } = context;
  if (isControllerContainment(body)) {
    await validateContainment(context, active, workspaceRetry);
  } else if (body.sourceIssueStatus === "todo" && requiresExecutionReconciliation(active.cause)) {
    assertBoard(req);
    await validateExecutionReconciliation({
      db: tx as unknown as Db,
      companyId: lockedIssue.companyId,
      issueId: lockedIssue.id,
      agentId: lockedIssue.assigneeAgentId,
      sourceRunId: active.evidence.runId ?? active.evidence.sourceRunId,
      decision: body.executionReconciliation,
    });
  } else if (body.executionReconciliation) {
    throw conflict(
      "An execution reconciliation must target the current execution recovery action and continue the task.",
    );
  }
}

async function validateContainment(
  { deps, req, tx, body, actor, lockedIssue }: RecoveryResolveContext,
  active: ActiveRecoveryAction,
  workspaceRetry: WorkspaceRetry,
) {
  const { actionId, outcome, sourceIssueStatus, workspaceBaseRef } = body;
  assertBoard(req);
  const permission = await deps.access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop",
    resource: { type: "company", companyId: lockedIssue.companyId } });
  if (!permission.allowed) throw forbidden(permission.explanation, authorizationDeniedDetails(permission));
  if (outcome !== "restored" || sourceIssueStatus !== lockedIssue.status || !actionId
    || active.id !== actionId || workspaceBaseRef || workspaceRetry)
    throw conflict("Containment only records the original execution. Keep the task unchanged, then use Retry separately.");
  await validateExecutionReconciliation({ db: tx as unknown as Db, companyId: lockedIssue.companyId,
    issueId: lockedIssue.id, agentId: lockedIssue.assigneeAgentId,
    sourceRunId: active.evidence.runId, decision: body.executionReconciliation,
    controllerContainment: { actionId, actorId: actor.actorId } });
}

/**
 * Prepares the retry of a restricted chat request. The durable worker, not a
 * best-effort generic wake, owns execution after commit and rechecks current
 * chat access. Returns null when no restricted chat owns the task.
 */
export async function prepareChatRetry(
  context: RecoveryResolveContext,
  active: ActiveRecoveryAction,
): Promise<ChatRetry | null> {
  const { deps, req, tx, body, lockedIssue } = context;
  if (isControllerContainment(body) || body.outcome !== "restored" || body.sourceIssueStatus !== "todo") return null;
  if (!(await hasRestrictedChat(context))) return null;
  // Admit the exact server-owned recovery evidence before resolving either record.
  const failedRunId = active.evidence?.runId;
  if (
    !deps.opts.chatRunRetries ||
    req.actor.type !== "board" ||
    !req.actor.userId ||
    typeof failedRunId !== "string" ||
    !isUuidLike(failedRunId) ||
    !lockedIssue.assigneeAgentId
  ) {
    throw conflict(
      "Restoring this task needs the exact failed chat request and current access. Send the request again in the current connected conversation; this recovery action has not been resolved.",
      { code: "chat_recovery_requires_authorized_context" },
    );
  }
  return deps.opts.chatRunRetries.prepareFailedChatRunRetry(tx, {
    companyId: lockedIssue.companyId,
    issueId: lockedIssue.id,
    agentId: lockedIssue.assigneeAgentId,
    failedRunId,
    initiatedByUserId: req.actor.userId,
  });
}

async function hasRestrictedChat({ tx, lockedIssue }: RecoveryResolveContext) {
  const [binding] = await tx
    .select({ id: chatConversations.id })
    .from(chatConversations)
    .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatConversations.endpointId))
    .where(and(
      eq(chatEndpoints.externalExecutionPolicy, "restricted"),
      eq(chatConversations.companyId, lockedIssue.companyId),
      eq(chatConversations.issueId, lockedIssue.id),
    ))
    .limit(1);
  return Boolean(binding);
}

export async function recordReconciliation(
  { tx, body, actor }: RecoveryResolveContext,
  active: ActiveRecoveryAction,
  chatRetry: ChatRetry | null,
) {
  if (!body.executionReconciliation) return;
  // The authorized chat retry is the sole durable delivery owner.
  // Never also enqueue a generic successor that lacks chat provenance.
  await markExecutionReconciliation(
    tx as unknown as Db,
    active,
    body.executionReconciliation,
    actor.actorId,
    chatRetry ? { kind: "chat_failed_run_retry", actionId: chatRetry.actionId } : undefined,
    isControllerContainment(body) ? { controllerContainmentOnly: true } : undefined,
  );
}
