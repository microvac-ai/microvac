import type { Context } from "@deepseek-ai/cordis";
import { and, asc, desc, eq, inArray, isNotNull, isNull, not, notInArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { heartbeatRuns, issueRecoveryActions, issueRelations, issues, issueThreadInteractions, projects } from "@paperclipai/db";
import {
  BLOCK_REASON_AGENT_FAILED,
  BLOCK_REASON_AWAITING_HUMAN_ANSWER,
  BLOCK_REASON_BLOCKED_BY_CHILD,
  BLOCK_REASON_BLOCKED_BY_PAUSED_PROJECT,
  type IssueBlockReason,
  type IssueBlockReasonDetail,
} from "@paperclipai/shared";
import {
  CLOSED_ISSUE_STATUSES,
  MAX_BLOCK_REASON_DEPTH,
  type BlockReasonDefinition,
  type BlockReasonScope,
  type BlockReasonSubject,
} from "./registry.js";

/** Run statuses that mean the agent's last attempt on the issue failed. */
export const FAILED_RUN_STATUSES = ["failed", "timed_out"] as const;
/** Recovery action statuses that mean the issue is still being recovered. */
export const OPEN_RECOVERY_STATUSES = ["active", "escalated"] as const;

const openIssue = (companyId: string) =>
  and(eq(issues.companyId, companyId), notInArray(issues.status, [...CLOSED_ISSUE_STATUSES]), isNull(issues.hiddenAt));

/** A pending interaction addressed only to an agent waits on that agent, not on a human. */
const waitsOnHuman = and(
  not(and(isNotNull(issueThreadInteractions.addresseeAgentId), isNull(issueThreadInteractions.addresseeUserId))!),
  // A presentation card (plugin card without actions, ADR 0015) waits on nobody.
  sql`not (${issueThreadInteractions.kind} = 'plugin_card'
    and coalesce(${issueThreadInteractions.payload} -> 'actions', '[]'::jsonb) = '[]'::jsonb)`,
)!;

function ids(issueList: BlockReasonSubject[]): string[] {
  return issueList.map((issue) => issue.id);
}

/** The agent asked a question (or another request) that only a human can answer. */
export const awaitingHumanAnswer: BlockReasonDefinition = {
  id: BLOCK_REASON_AWAITING_HUMAN_ANSWER,
  label: "Awaiting your answer",
  priority: 10,
  async detect(issueList, { db, companyId }) {
    const rows = await db
      .select({
        id: issueThreadInteractions.id,
        issueId: issueThreadInteractions.issueId,
        title: issueThreadInteractions.title,
        kind: issueThreadInteractions.kind,
      })
      .from(issueThreadInteractions)
      .where(and(
        eq(issueThreadInteractions.companyId, companyId),
        inArray(issueThreadInteractions.issueId, ids(issueList)),
        eq(issueThreadInteractions.status, "pending"),
        waitsOnHuman,
      ))
      .orderBy(asc(issueThreadInteractions.createdAt));
    const found = new Map<string, IssueBlockReasonDetail | null>();
    for (const row of rows) if (!found.has(row.issueId)) found.set(row.issueId, { text: row.title ?? row.kind, interactionId: row.id });
    return found;
  },
  async candidates({ db, companyId }) {
    const rows = await db
      .selectDistinct({ id: issues.id })
      .from(issueThreadInteractions)
      .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
      .where(and(
        eq(issueThreadInteractions.companyId, companyId),
        eq(issueThreadInteractions.status, "pending"),
        waitsOnHuman,
        openIssue(companyId),
      ));
    return rows.map((row) => row.id);
  },
};

/** The agent's last run on the issue failed, or the issue is under recovery. */
export const agentFailed: BlockReasonDefinition = {
  id: BLOCK_REASON_AGENT_FAILED,
  label: "Agent failed",
  priority: 20,
  async detect(issueList, { db, companyId }) {
    const issueIds = ids(issueList);
    const [recoveries, latestRuns] = await Promise.all([
      db
        .select({ issueId: issueRecoveryActions.sourceIssueId, nextAction: issueRecoveryActions.nextAction })
        .from(issueRecoveryActions)
        .where(and(
          eq(issueRecoveryActions.companyId, companyId),
          inArray(issueRecoveryActions.sourceIssueId, issueIds),
          inArray(issueRecoveryActions.status, [...OPEN_RECOVERY_STATUSES]),
        ))
        .orderBy(desc(issueRecoveryActions.updatedAt)),
      db
        .selectDistinctOn([heartbeatRuns.issueId], { issueId: heartbeatRuns.issueId, status: heartbeatRuns.status, error: heartbeatRuns.error })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.issueId, issueIds)))
        .orderBy(heartbeatRuns.issueId, desc(heartbeatRuns.createdAt)),
    ]);
    const found = new Map<string, IssueBlockReasonDetail | null>();
    for (const row of latestRuns) {
      if (row.issueId && (FAILED_RUN_STATUSES as readonly string[]).includes(row.status)) {
        found.set(row.issueId, row.error ? { text: row.error.slice(0, 200) } : null);
      }
    }
    for (const row of recoveries) if (!found.has(row.issueId)) found.set(row.issueId, { text: row.nextAction });
    return found;
  },
  async candidates({ db, companyId }) {
    const [recoveries, latestRuns] = await Promise.all([
      db
        .selectDistinct({ id: issues.id })
        .from(issueRecoveryActions)
        .innerJoin(issues, eq(issues.id, issueRecoveryActions.sourceIssueId))
        .where(and(
          eq(issueRecoveryActions.companyId, companyId),
          inArray(issueRecoveryActions.status, [...OPEN_RECOVERY_STATUSES]),
          openIssue(companyId),
        )),
      db
        .selectDistinctOn([heartbeatRuns.issueId], { issueId: heartbeatRuns.issueId, status: heartbeatRuns.status })
        .from(heartbeatRuns)
        .innerJoin(issues, eq(issues.id, heartbeatRuns.issueId))
        .where(and(eq(heartbeatRuns.companyId, companyId), openIssue(companyId)))
        .orderBy(heartbeatRuns.issueId, desc(heartbeatRuns.createdAt)),
    ]);
    const result = new Set(recoveries.map((row) => row.id));
    for (const row of latestRuns) {
      if (row.issueId && (FAILED_RUN_STATUSES as readonly string[]).includes(row.status)) result.add(row.issueId);
    }
    return result;
  },
};

/**
 * Where an inherited reason really sits: the descendant's own detail when it
 * inherited too. A pending question's interaction is kept, so a push for the
 * parent opens that question's card.
 */
export function inheritedDetail(child: BlockReasonSubject, reason: IssueBlockReason): IssueBlockReasonDetail {
  if (reason.id === BLOCK_REASON_BLOCKED_BY_CHILD && reason.detail) return reason.detail;
  const detail: IssueBlockReasonDetail = { issueId: child.id, identifier: child.identifier ?? null, title: child.title ?? null, reasonId: reason.id };
  if (reason.detail?.interactionId) detail.interactionId = reason.detail.interactionId;
  return detail;
}

/**
 * An open sub-issue has a block reason. The parent says why: the detail names
 * the descendant where the cause sits and that descendant's reason.
 */
export const blockedByChild: BlockReasonDefinition = {
  id: BLOCK_REASON_BLOCKED_BY_CHILD,
  label: "Blocked by a subtask",
  priority: 30,
  async detect(issueList, scope: BlockReasonScope) {
    const { db, companyId } = scope;
    const children: BlockReasonSubject[] = await db
      .select({ id: issues.id, status: issues.status, parentId: issues.parentId, identifier: issues.identifier, title: issues.title })
      .from(issues)
      .where(and(openIssue(companyId), inArray(issues.parentId, ids(issueList))))
      .orderBy(asc(issues.createdAt));
    const found = new Map<string, IssueBlockReasonDetail | null>();
    if (children.length === 0) return found;
    const childReasons = await scope.reasonsFor(children);
    const best = new Map<string, IssueBlockReason>();
    for (const child of children) {
      const reason = childReasons.get(child.id)?.[0];
      if (!reason || !child.parentId) continue;
      const current = best.get(child.parentId);
      if (current && current.priority <= reason.priority) continue;
      best.set(child.parentId, reason);
      found.set(child.parentId, inheritedDetail(child, reason));
    }
    return found;
  },
  async candidates(scope) {
    const { db, companyId } = scope;
    const result = new Set<string>();
    let frontier = [...(await scope.candidateIds(BLOCK_REASON_BLOCKED_BY_CHILD))];
    const seen = new Set(frontier);
    for (let depth = 0; frontier.length > 0 && depth < MAX_BLOCK_REASON_DEPTH; depth += 1) {
      const parents = await db
        .selectDistinct({ id: issues.id })
        .from(issues)
        .where(and(
          openIssue(companyId),
          inArray(
            issues.id,
            db.select({ parentId: issues.parentId }).from(issues).where(and(
              eq(issues.companyId, companyId),
              inArray(issues.id, frontier),
              isNotNull(issues.parentId),
            )),
          ),
        ));
      frontier = [];
      for (const { id } of parents) {
        result.add(id);
        if (!seen.has(id)) {
          seen.add(id);
          frontier.push(id);
        }
      }
    }
    return result;
  },
};

/** The text of the paused-project cause, e.g. « Blocked by project Website, paused until 2027-06-01 ». */
export function pausedProjectText(projectName: string, resumeAt: Date | null): string {
  return resumeAt
    ? `Blocked by project ${projectName}, paused until ${resumeAt.toISOString().slice(0, 10)}`
    : `Blocked by project ${projectName}, paused`;
}

/** Open blockers (`blocks` relations) that sit in a manually paused project (ADR 0030). */
function pausedProjectBlockers(scope: BlockReasonScope, blockedIssueIds?: string[]) {
  const blocker = alias(issues, "paused_blocker");
  return scope.db
    .select({
      blockedIssueId: issueRelations.relatedIssueId,
      issueId: blocker.id,
      identifier: blocker.identifier,
      title: blocker.title,
      projectId: projects.id,
      projectName: projects.name,
      resumeAt: projects.resumeAt,
    })
    .from(issueRelations)
    .innerJoin(blocker, eq(blocker.id, issueRelations.issueId))
    .innerJoin(projects, eq(projects.id, blocker.projectId))
    .innerJoin(issues, eq(issues.id, issueRelations.relatedIssueId))
    .where(and(
      eq(issueRelations.companyId, scope.companyId),
      eq(issueRelations.type, "blocks"),
      eq(blocker.companyId, scope.companyId),
      notInArray(blocker.status, [...CLOSED_ISSUE_STATUSES]),
      isNotNull(projects.pausedAt),
      eq(projects.pauseReason, "manual"),
      openIssue(scope.companyId),
      ...(blockedIssueIds ? [inArray(issueRelations.relatedIssueId, blockedIssueIds)] : []),
    ))
    .orderBy(asc(blocker.issueNumber));
}

/** A task waits on a task of a project someone paused or snoozed. */
export const blockedByPausedProject: BlockReasonDefinition = {
  id: BLOCK_REASON_BLOCKED_BY_PAUSED_PROJECT,
  label: "Blocked by a paused project",
  priority: 40,
  async detect(issueList, scope) {
    const found = new Map<string, IssueBlockReasonDetail | null>();
    for (const row of await pausedProjectBlockers(scope, ids(issueList))) {
      if (found.has(row.blockedIssueId)) continue;
      found.set(row.blockedIssueId, {
        issueId: row.issueId,
        identifier: row.identifier,
        title: row.title,
        projectId: row.projectId,
        projectName: row.projectName,
        resumeAt: row.resumeAt?.toISOString() ?? null,
        text: pausedProjectText(row.projectName, row.resumeAt),
      });
    }
    return found;
  },
  async candidates(scope) {
    return new Set((await pausedProjectBlockers(scope)).map((row) => row.blockedIssueId));
  },
};

export const DEFAULT_BLOCK_REASONS = [awaitingHumanAnswer, agentFailed, blockedByChild, blockedByPausedProject];

/** Built-in kernel plugin registering Microvac's default block reasons. */
export const name = "microvac/default-block-reasons";
export const inject = ["blockReasons"];

export function apply(ctx: Context): void {
  for (const definition of DEFAULT_BLOCK_REASONS) ctx.blockReasons.register(definition);
}
