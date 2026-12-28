import type { Request, Response } from "express";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { issueRecoveryActions } from "@paperclipai/db";
import { EXECUTION_RECONCILIATION_CAUSES } from "@paperclipai/shared";
import { badRequest, notFound } from "../../errors.js";
import { issueRecoveryActionReadModel } from "../../services/issue-recovery-actions.js";
import { unreconciledNativeExportPredicate } from "../../services/native-runtime/native-workspace-reconstruction.js";
import { LEGACY_WORKSPACE_RECOVERY_SCHEMA } from "../../services/workspace-restore-recovery-state.js";
import { inspectWorkspaceSource } from "../../services/workspace-source-inspection.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import type { IssueRecoveryRouteDeps, RecoveryIssue } from "./recovery-route-deps.js";

const sourceQuerySchema = z.object({
  inspectSourceRunId: z.string().uuid(),
  inspectSourceActionId: z.string().uuid().optional(),
});

export async function readRecoveryActions(deps: IssueRecoveryRouteDeps, req: Request, res: Response) {
  const issue = await getAccessibleResource(req, res, deps.getIssueById(req, req.params.id as string), "Issue not found");
  if (!issue) return;
  if (!(await deps.assertIssueReadAllowed(req, res, issue))) return;
  if (req.query.inspectSourceRunId !== undefined || req.query.inspectSourceActionId !== undefined) {
    res.json(await readSourceActions(deps, issue, req.query));
    return;
  }
  const active = await deps.revalidateActiveSourceRecoveryForRead({
    issue,
    trigger: "read_projection",
    actor: getActorInfo(req),
  });
  const retainedHolds = await listRetainedHolds(deps, issue);
  res.json({
    active,
    actions: [...(active ? [active] : []), ...retainedHolds
      .filter(action => action.id !== active?.id).map(issueRecoveryActionReadModel)],
  });
}

async function readSourceActions({ db }: IssueRecoveryRouteDeps, issue: RecoveryIssue, query: Request["query"]) {
  const selected = sourceQuerySchema.safeParse(query);
  if (!selected.success) throw badRequest("A valid source run and optional recovery action are required.");
  const { inspectSourceRunId: runId, inspectSourceActionId: actionId } = selected.data;
  const rows = await db.select().from(issueRecoveryActions).where(and(
    eq(issueRecoveryActions.companyId, issue.companyId), eq(issueRecoveryActions.sourceIssueId, issue.id),
    sql`${issueRecoveryActions.evidence}->>'runId' = ${runId}`,
    actionId ? eq(issueRecoveryActions.id, actionId) : undefined,
  )).orderBy(desc(issueRecoveryActions.createdAt)).limit(actionId ? 1 : 20);
  if (actionId && !rows[0]) throw notFound("Recovery source not found.");
  const actions = rows.map(issueRecoveryActionReadModel);
  const sourceInspection = actionId ? await inspectWorkspaceSource(db, {
    companyId: issue.companyId, issueId: issue.id, runId, actionId,
  }) : undefined;
  return { active: actions.find(action => ["active", "escalated"].includes(action.status)) ?? null,
    actions, ...(sourceInspection ? { sourceInspection } : {}) };
}

function listRetainedHolds({ db }: IssueRecoveryRouteDeps, issue: RecoveryIssue) {
  return db.select().from(issueRecoveryActions).where(and(
    eq(issueRecoveryActions.companyId, issue.companyId), eq(issueRecoveryActions.sourceIssueId, issue.id),
    or(unreconciledNativeExportPredicate(), and(
      sql`${issueRecoveryActions.evidence}->'automaticRecovery'->>'replay' = 'blocked'`, or(
      sql`${issueRecoveryActions.evidence}->'workspaceRestoreRecovery'->>'schema' = ${LEGACY_WORKSPACE_RECOVERY_SCHEMA}`,
      inArray(issueRecoveryActions.cause, [...EXECUTION_RECONCILIATION_CAUSES]),
    ))),
  )).orderBy(desc(issueRecoveryActions.createdAt));
}
