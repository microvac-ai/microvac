import { createHash } from "node:crypto";
import { and, eq, inArray, ne, notInArray, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  activityLog,
  agentWakeupRequests,
  approvals,
  heartbeatRuns,
  issueApprovals,
  issueComments,
  issueRelations,
  issueThreadInteractions,
  issueWorkProducts,
  issues,
} from "@paperclipai/db";
import { parseIssueExecutionState } from "../issue-execution-policy.js";

const ACTIVE_RUN_STATUSES = ["queued", "running", "scheduled_retry"] as const;

/**
 * Consecutive owner repair wakes allowed for one unchanged source state. A
 * second repair without meaningful new activity (see
 * `collectDispositionRepairSourceState`) escalates to the board instead of
 * spending another LLM run on the same parked issue.
 */
export const DISPOSITION_REPAIR_MAX_ATTEMPTS = 1;
export const DISPOSITION_REPAIR_BASE_DELAYS_MS = [0, 60_000, 120_000, 240_000, 480_000] as const;

type DispositionRepairIssue = Pick<
  typeof issues.$inferSelect,
  | "id"
  | "companyId"
  | "status"
  | "assigneeAgentId"
  | "assigneeUserId"
  | "executionPolicy"
  | "executionState"
  | "monitorNextCheckAt"
>;

export const dispositionRepairIssueFields = {
  id: issues.id,
  companyId: issues.companyId,
  status: issues.status,
  assigneeAgentId: issues.assigneeAgentId,
  assigneeUserId: issues.assigneeUserId,
  executionPolicy: issues.executionPolicy,
  executionState: issues.executionState,
  monitorNextCheckAt: issues.monitorNextCheckAt,
};

export type DispositionRepairSourceState = {
  fingerprint: string;
  dependencyIssueIds: string[];
  hasActiveExecutionPath: boolean;
  hasDurableWaitingPath: boolean;
  durablePathReason: string | null;
};

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function boundedRecoveryDelayMs(
  attempt: number,
  fingerprint: string,
  delays: readonly number[],
  lane: string,
) {
  const baseDelayMs = delays[attempt - 1];
  if (baseDelayMs === undefined) throw new Error(`Invalid ${lane} attempt: ${attempt}`);
  if (baseDelayMs === 0) return { baseDelayMs, jitterMs: 0, delayMs: 0 };

  const jitterBoundMs = Math.floor(baseDelayMs * 0.1);
  const sample = Number.parseInt(
    createHash("sha256").update(`${fingerprint}:${attempt}`).digest("hex").slice(0, 8),
    16,
  );
  const jitterMs = sample % (jitterBoundMs + 1);
  return { baseDelayMs, jitterMs, delayMs: baseDelayMs + jitterMs };
}

export function dispositionRepairDelayMs(attempt: number, fingerprint: string) {
  return boundedRecoveryDelayMs(
    attempt,
    fingerprint,
    DISPOSITION_REPAIR_BASE_DELAYS_MS,
    "disposition repair",
  );
}

type DurableWaitingFacts = {
  hasBlocker: boolean;
  hasPendingInteraction: boolean;
  hasPendingApproval: boolean;
};

function dispositionRepairDurablePathReason(issue: DispositionRepairIssue, facts: DurableWaitingFacts) {
  return issue.assigneeUserId
    ? "user_owner"
    : facts.hasBlocker
      ? "blocker"
      : issue.monitorNextCheckAt && issue.monitorNextCheckAt.getTime() > Date.now()
        ? "monitor"
        : parseIssueExecutionState(issue.executionState)?.status === "pending"
          ? "execution_stage"
          : facts.hasPendingInteraction
            ? "interaction"
            : facts.hasPendingApproval
              ? "approval"
              : null;
}

/** Current wait facts for recovery resolution, without collecting retry fingerprints. */
export async function readDispositionRepairDurableWaitingState(
  db: Db,
  input: { issue: DispositionRepairIssue },
): Promise<Pick<DispositionRepairSourceState, "hasDurableWaitingPath" | "durablePathReason">> {
  const issue = input.issue;
  const [facts] = await db.execute<DurableWaitingFacts>(sql`select
    exists (select 1 from ${issueRelations}
      inner join ${issues} on ${issues.companyId} = ${issueRelations.companyId}
        and ${issues.id} = ${issueRelations.issueId}
      where ${issueRelations.companyId} = ${issue.companyId}
        and ${issueRelations.relatedIssueId} = ${issue.id}
        and ${issueRelations.type} = 'blocks'
        and ${issues.status} not in ('done', 'cancelled')
        and ${issues.hiddenAt} is null) as "hasBlocker",
    exists (select 1 from ${issueThreadInteractions}
      where ${issueThreadInteractions.companyId} = ${issue.companyId}
        and ${issueThreadInteractions.issueId} = ${issue.id}
        and ${issueThreadInteractions.status} = 'pending') as "hasPendingInteraction",
    exists (select 1 from ${issueApprovals}
      inner join ${approvals} on ${issueApprovals.approvalId} = ${approvals.id}
        and ${issueApprovals.companyId} = ${approvals.companyId}
      where ${issueApprovals.companyId} = ${issue.companyId}
        and ${approvals.companyId} = ${issue.companyId}
        and ${issueApprovals.issueId} = ${issue.id}
        and ${approvals.status} in ('pending', 'revision_requested')) as "hasPendingApproval"`);
  const durablePathReason = dispositionRepairDurablePathReason(issue, facts!);
  return { hasDurableWaitingPath: durablePathReason !== null, durablePathReason };
}

/**
 * A comment counts as meaningful new activity when a person or an agent other
 * than the owner wrote it. The owner's own prose (including board-sentinel
 * comments attributed back to it) and system notices do not.
 */
function externalCommentCondition(issue: DispositionRepairIssue): SQL {
  const author = sql`coalesce(${issueComments.derivedAuthorAgentId}, ${issueComments.authorAgentId})`;
  return and(
    eq(issueComments.companyId, issue.companyId),
    eq(issueComments.issueId, issue.id),
    sql`${issueComments.deletedAt} is null`,
    sql`coalesce(${issueComments.authorType}, '') <> 'system'`,
    issue.assigneeAgentId
      ? sql`((${author} is null and ${issueComments.authorUserId} is not null)
          or ${author} <> ${issue.assigneeAgentId}::uuid)`
      : sql`(${issueComments.authorUserId} is not null or ${issueComments.authorAgentId} is not null)`,
  )!;
}

/**
 * Status/assignee changes and reassignments made by a person or by another
 * agent. System recovery transitions and the owner's own edits are excluded
 * so a repair run cannot reset its own budget.
 */
function externalUpdateCondition(issue: DispositionRepairIssue): SQL {
  return and(
    eq(activityLog.companyId, issue.companyId),
    eq(activityLog.entityType, "issue"),
    eq(activityLog.entityId, issue.id),
    sql`(${activityLog.action} = 'issue.reassigned'
      or (${activityLog.action} = 'issue.updated'
        and jsonb_typeof(${activityLog.details} -> '_previous') = 'object'
        and exists (
          select 1 from jsonb_object_keys(${activityLog.details} -> '_previous') as previous_key
          where previous_key in ('status', 'assigneeAgentId', 'assigneeUserId')
        )))`,
    issue.assigneeAgentId
      ? sql`(${activityLog.actorType} = 'user'
        or (${activityLog.actorType} = 'agent' and ${activityLog.actorId} <> ${issue.assigneeAgentId}))`
      : sql`${activityLog.actorType} in ('user', 'agent')`,
  )!;
}

/** Wake statuses that mean a repair run was handed to (or consumed by) the owner. */
const CONSUMED_REPAIR_WAKE_STATUSES = ["claimed", "completed", "failed", "timed_out"] as const;

/**
 * Owner repair wakes already spent on this issue since its latest meaningful
 * activity: a comment by a person or another agent, an answered interaction,
 * or a status/assignee change by a person or another agent. Derived from
 * durable rows only, so it survives restarts and spans repair episodes.
 */
export async function countDispositionRepairsSinceMeaningfulActivity(
  db: Db,
  input: { issue: DispositionRepairIssue },
): Promise<{ repairs: number; lastMeaningfulActivityAt: Date | null }> {
  const issue = input.issue;
  const [row] = await db.execute<{ repairs: number; lastMeaningfulActivityAtMs: number | string | null }>(sql`
    with activity as (
      select greatest(
        (select max(${issueComments.createdAt}) from ${issueComments}
          where ${externalCommentCondition(issue)}),
        (select max(coalesce(${issueThreadInteractions.resolvedAt}, ${issueThreadInteractions.updatedAt}))
          from ${issueThreadInteractions}
          where ${issueThreadInteractions.companyId} = ${issue.companyId}
            and ${issueThreadInteractions.issueId} = ${issue.id}
            and ${issueThreadInteractions.status} in ('answered', 'accepted', 'rejected')),
        (select max(${activityLog.createdAt}) from ${activityLog}
          where ${externalUpdateCondition(issue)})
      ) as at
    )
    select
      (select count(*)::int from ${agentWakeupRequests}
        where ${agentWakeupRequests.companyId} = ${issue.companyId}
          and ${agentWakeupRequests.payload} ->> 'issueId' = ${issue.id}
          and ${agentWakeupRequests.reason} = 'issue_disposition_repair'
          and ${agentWakeupRequests.status} in (${sql.join(
            CONSUMED_REPAIR_WAKE_STATUSES.map((status) => sql`${status}`),
            sql`, `,
          )})
          and ((select at from activity) is null
            or ${agentWakeupRequests.createdAt} > (select at from activity))) as "repairs",
      (select (extract(epoch from at) * 1000)::float8 from activity) as "lastMeaningfulActivityAtMs"`);
  return {
    repairs: Number(row?.repairs ?? 0),
    lastMeaningfulActivityAt:
      row?.lastMeaningfulActivityAtMs != null ? new Date(Number(row.lastMeaningfulActivityAtMs)) : null,
  };
}

export async function collectDispositionRepairSourceState(
  db: Db,
  input: {
    issue: DispositionRepairIssue;
    excludeRunId?: string | null;
    excludeWakeupRequestId?: string | null;
  },
): Promise<DispositionRepairSourceState> {
  const issue = input.issue;
  const [
    blockers,
    children,
    interactions,
    linkedApprovals,
    workProducts,
    activeRuns,
    queuedWakes,
    externalComments,
    externalUpdates,
  ] =
    await Promise.all([
      db
        .select({ id: issues.id, status: issues.status, assigneeAgentId: issues.assigneeAgentId })
        .from(issueRelations)
        .innerJoin(
          issues,
          and(eq(issues.companyId, issueRelations.companyId), eq(issues.id, issueRelations.issueId)),
        )
        .where(
          and(
            eq(issueRelations.companyId, issue.companyId),
            eq(issueRelations.relatedIssueId, issue.id),
            eq(issueRelations.type, "blocks"),
            notInArray(issues.status, ["done", "cancelled"]),
            sql`${issues.hiddenAt} is null`,
          ),
        ),
      db
        .select({ id: issues.id, status: issues.status, assigneeAgentId: issues.assigneeAgentId })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, issue.companyId),
            eq(issues.parentId, issue.id),
            notInArray(issues.status, ["done", "cancelled"]),
            sql`${issues.hiddenAt} is null`,
          ),
        ),
      db
        .select({
          id: issueThreadInteractions.id,
          status: issueThreadInteractions.status,
          kind: issueThreadInteractions.kind,
          continuationPolicy: issueThreadInteractions.continuationPolicy,
          updatedAt: issueThreadInteractions.updatedAt,
        })
        .from(issueThreadInteractions)
        .where(
          and(
            eq(issueThreadInteractions.companyId, issue.companyId),
            eq(issueThreadInteractions.issueId, issue.id),
            inArray(issueThreadInteractions.status, ["pending", "accepted", "answered"]),
          ),
        ),
      db
        .select({ id: approvals.id, status: approvals.status, decidedAt: approvals.decidedAt })
        .from(issueApprovals)
        .innerJoin(
          approvals,
          and(
            eq(issueApprovals.approvalId, approvals.id),
            eq(issueApprovals.companyId, approvals.companyId),
          ),
        )
        .where(
          and(
            eq(issueApprovals.companyId, issue.companyId),
            eq(approvals.companyId, issue.companyId),
            eq(issueApprovals.issueId, issue.id),
            inArray(approvals.status, ["pending", "revision_requested", "approved"]),
          ),
        ),
      db
        .select({
          id: issueWorkProducts.id,
          type: issueWorkProducts.type,
          status: issueWorkProducts.status,
          reviewState: issueWorkProducts.reviewState,
          updatedAt: issueWorkProducts.updatedAt,
        })
        .from(issueWorkProducts)
        .where(
          and(
            eq(issueWorkProducts.companyId, issue.companyId),
            eq(issueWorkProducts.issueId, issue.id),
          ),
        ),
      db
        .select({ id: heartbeatRuns.id, agentId: heartbeatRuns.agentId, status: heartbeatRuns.status })
        .from(heartbeatRuns)
        .where(
          and(
            eq(heartbeatRuns.companyId, issue.companyId),
            inArray(heartbeatRuns.status, [...ACTIVE_RUN_STATUSES]),
            sql`${heartbeatRuns.contextSnapshot} ->> 'issueId' = ${issue.id}`,
            input.excludeRunId ? ne(heartbeatRuns.id, input.excludeRunId) : sql`true`,
          ),
        ),
      db
        .select({ id: agentWakeupRequests.id, agentId: agentWakeupRequests.agentId, status: agentWakeupRequests.status })
        .from(agentWakeupRequests)
        .where(
          and(
            eq(agentWakeupRequests.companyId, issue.companyId),
            inArray(agentWakeupRequests.status, ["queued", "deferred_issue_execution"]),
            sql`${agentWakeupRequests.payload} ->> 'issueId' = ${issue.id}`,
            input.excludeWakeupRequestId
              ? ne(agentWakeupRequests.id, input.excludeWakeupRequestId)
              : sql`true`,
          ),
        ),
      // Meaningful new activity changes the source state, so the consecutive
      // repair counter restarts (see externalCommentCondition/externalUpdateCondition).
      db
        .select({
          count: sql<number>`count(*)::int`,
          latestAt: sql<string | null>`max(${issueComments.createdAt})::text`,
        })
        .from(issueComments)
        .where(externalCommentCondition(issue)),
      db
        .select({
          count: sql<number>`count(*)::int`,
          latestAt: sql<string | null>`max(${activityLog.createdAt})::text`,
        })
        .from(activityLog)
        .where(externalUpdateCondition(issue)),
    ]);

  const externalCommentCount = Number(externalComments[0]?.count ?? 0);
  const externalUpdateCount = Number(externalUpdates[0]?.count ?? 0);

  const durablePathReason = dispositionRepairDurablePathReason(issue, {
    hasBlocker: blockers.length > 0,
    hasPendingInteraction: interactions.some((row) => row.status === "pending"),
    hasPendingApproval: linkedApprovals.some((row) => row.status === "pending" || row.status === "revision_requested"),
  });

  const durableState = {
    source: {
      status: issue.status,
      assigneeAgentId: issue.assigneeAgentId,
      assigneeUserId: issue.assigneeUserId,
      executionPolicy: issue.executionPolicy,
      executionState: issue.executionState,
      monitorNextCheckAt: issue.monitorNextCheckAt?.toISOString() ?? null,
    },
    blockers: blockers.sort((a, b) => a.id.localeCompare(b.id)),
    children: children.sort((a, b) => a.id.localeCompare(b.id)),
    interactions: interactions
      .map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    approvals: linkedApprovals
      .map((row) => ({ ...row, decidedAt: row.decidedAt?.toISOString() ?? null }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    workProducts: workProducts
      .map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    // Only present once such activity exists, so issues without any keep
    // their previous fingerprint (and spent attempts) across this upgrade.
    ...(externalCommentCount > 0 || externalUpdateCount > 0
      ? {
          externalActivity: {
            comments: { count: externalCommentCount, latestAt: externalComments[0]?.latestAt ?? null },
            updates: { count: externalUpdateCount, latestAt: externalUpdates[0]?.latestAt ?? null },
          },
        }
      : {}),
  };
  const digest = createHash("sha256").update(stableJson(durableState)).digest("hex");

  return {
    fingerprint: `disposition_repair:v1:${digest}`,
    dependencyIssueIds: [...new Set([...blockers.map((row) => row.id), ...children.map((row) => row.id)])],
    hasActiveExecutionPath: activeRuns.length > 0 || queuedWakes.length > 0,
    hasDurableWaitingPath: durablePathReason !== null,
    durablePathReason,
  };
}
