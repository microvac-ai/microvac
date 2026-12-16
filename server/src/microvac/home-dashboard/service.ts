// MON-1635: server-side aggregation for the Microvac home view — one read
// that gives a company's (or, via the all-companies wrapper, every company's)
// pending-decisions/blocked counts, a per-project/agent/goal progress table,
// a "what happened" summary for the chosen period, the person's last visit,
// and a provider-quota alert. See docs/microvac/home-dashboard.md for the
// full decision record (grill of 2026-12-12, Antoine).

import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  type Db,
  agents,
  aiAccountQuotaReadings,
  goals,
  issues,
  projectWorkspaces,
  projects,
  toolConnections,
  userCompanyPreferences,
} from "@paperclipai/db";
import {
  aiConnectionMetadataSchema,
  type HomeDashboardDelivery,
  type HomeDashboardGroupBy,
  type HomeDashboardQuotaAlert,
  type HomeDashboardResult,
  type HomeDashboardRow,
  type HomeDashboardSince,
} from "@paperclipai/shared";
import { quotaReadingIsStale } from "../../services/ai-connection-quota-collector.js";
import { sidebarBadgeService } from "../../services/sidebar-badges.js";
import { resolveGitHubApiCredential } from "../../services/git-credentials.js";
import { buildHomeDashboardGitHubGetter, readProjectDelivery } from "./github-delivery.js";

const QUOTA_ALERT_THRESHOLD_PERCENT = 80;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

const OPEN_STATUSES = ["backlog", "todo"] as const;
const IN_PROGRESS_STATUSES = ["in_progress", "in_review"] as const;
const CLOSED_STATUSES = ["done", "cancelled"] as const;

/** The timestamp an issue counts as closed at: when it was completed, else when it was cancelled. */
const closedAtExpr = sql<Date>`coalesce(${issues.completedAt}, ${issues.cancelledAt})`;

interface IssueBucketRow {
  bucketId: string | null;
  open: number;
  inProgress: number;
  blocked: number;
  closed7d: number;
  lastActivityAt: Date | null;
}

async function bucketedIssueCounts(
  db: Db,
  companyId: string,
  groupBy: HomeDashboardGroupBy,
  now: Date,
): Promise<Map<string, IssueBucketRow>> {
  const bucketColumn = groupBy === "project" ? issues.projectId
    : groupBy === "agent" ? issues.assigneeAgentId
    : issues.goalId;
  const since7d = new Date(now.getTime() - SEVEN_DAYS_MS);
  const rows = await db
    .select({
      bucketId: bucketColumn,
      open: sql<number>`count(*) filter (where ${inArray(issues.status, [...OPEN_STATUSES])})`,
      inProgress: sql<number>`count(*) filter (where ${inArray(issues.status, [...IN_PROGRESS_STATUSES])})`,
      blocked: sql<number>`count(*) filter (where ${eq(issues.status, "blocked")})`,
      closed7d: sql<number>`count(*) filter (where ${inArray(issues.status, [...CLOSED_STATUSES])} and ${closedAtExpr} >= ${since7d.toISOString()})`,
      lastActivityAt: sql<Date | null>`max(${issues.updatedAt})`,
    })
    .from(issues)
    .where(and(
      eq(issues.companyId, companyId),
      eq(issues.scope, "board"),
      isNull(issues.hiddenAt),
      sql`${bucketColumn} is not null`,
    ))
    .groupBy(bucketColumn);
  const map = new Map<string, IssueBucketRow>();
  for (const row of rows) {
    if (!row.bucketId) continue;
    map.set(row.bucketId, {
      bucketId: row.bucketId,
      open: Number(row.open), inProgress: Number(row.inProgress),
      blocked: Number(row.blocked), closed7d: Number(row.closed7d),
      // The raw sql `max(...)` aggregate loses the timestamp column's decode
      // function: the pg driver hands back a string here, not a Date,
      // whatever `sql<Date | null>` claims at the type level (MON-1636).
      lastActivityAt: row.lastActivityAt ? new Date(row.lastActivityAt) : null,
    });
  }
  return map;
}

const EMPTY_BUCKET: Omit<IssueBucketRow, "bucketId"> = { open: 0, inProgress: 0, blocked: 0, closed7d: 0, lastActivityAt: null };

interface BucketUniverseRow { id: string; name: string; repoUrl: string | null }

async function bucketUniverse(db: Db, companyId: string, groupBy: HomeDashboardGroupBy): Promise<BucketUniverseRow[]> {
  if (groupBy === "agent") {
    return db
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), sql`${agents.status} <> 'terminated'`))
      .then((rows) => rows.map((r) => ({ ...r, repoUrl: null })));
  }
  if (groupBy === "goal") {
    // Decision #5: a goal with no linked project still renders, with empty counts.
    return db
      .select({ id: goals.id, name: goals.title })
      .from(goals)
      .where(eq(goals.companyId, companyId))
      .then((rows) => rows.map((r) => ({ ...r, repoUrl: null })));
  }
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      repoUrl: projectWorkspaces.repoUrl,
    })
    .from(projects)
    .leftJoin(projectWorkspaces, and(
      eq(projectWorkspaces.projectId, projects.id),
      eq(projectWorkspaces.isPrimary, true),
    ))
    .where(and(eq(projects.companyId, companyId), isNull(projects.archivedAt)));
  return rows;
}

function sinceFromFor(since: HomeDashboardSince, now: Date, previousVisit: Date | null): Date {
  if (since === "24h") return new Date(now.getTime() - TWENTY_FOUR_HOURS_MS);
  if (since === "7d") return new Date(now.getTime() - SEVEN_DAYS_MS);
  // last_visit: no prior visit on record falls back to the 7-day window so
  // the first-ever visit still shows a bounded summary instead of "all time".
  return previousVisit ?? new Date(now.getTime() - SEVEN_DAYS_MS);
}

async function readQuotaAlert(db: Db, companyId: string, now: Date): Promise<HomeDashboardQuotaAlert> {
  const readings = await db
    .select({
      usedPercent: aiAccountQuotaReadings.usedPercent,
      observedAt: aiAccountQuotaReadings.observedAt,
      connectionId: aiAccountQuotaReadings.connectionId,
    })
    .from(aiAccountQuotaReadings)
    .where(eq(aiAccountQuotaReadings.companyId, companyId));
  const worst = readings
    .filter((r) => !quotaReadingIsStale(r.observedAt, now))
    .reduce<typeof readings[number] | null>(
      (best, r) => (!best || r.usedPercent > best.usedPercent ? r : best),
      null,
    );
  if (!worst || worst.usedPercent < QUOTA_ALERT_THRESHOLD_PERCENT) {
    return { triggered: false, provider: null, usedPercent: null };
  }
  const [connection] = await db.select().from(toolConnections).where(eq(toolConnections.id, worst.connectionId)).limit(1);
  const metadata = connection ? aiConnectionMetadataSchema.safeParse(connection.config.ai) : null;
  return {
    triggered: true,
    provider: metadata?.success ? metadata.data.provider : null,
    usedPercent: worst.usedPercent,
  };
}

export function homeDashboardService(db: Db) {
  return {
    async get(
      companyId: string,
      userId: string | null,
      options: { groupBy?: HomeDashboardGroupBy; since?: HomeDashboardSince } = {},
    ): Promise<HomeDashboardResult> {
      const groupBy = options.groupBy ?? "project";
      const since = options.since ?? "last_visit";
      const now = new Date();

      const [preferenceRow] = userId
        ? await db
          .select({ homeLastVisitedAt: userCompanyPreferences.homeLastVisitedAt })
          .from(userCompanyPreferences)
          .where(and(eq(userCompanyPreferences.companyId, companyId), eq(userCompanyPreferences.userId, userId)))
          .limit(1)
        : [];
      const previousVisit = preferenceRow?.homeLastVisitedAt ?? null;
      const sinceFrom = sinceFromFor(since, now, previousVisit);

      const [universe, bucketCounts, badges, quotaAlert, githubToken] = await Promise.all([
        bucketUniverse(db, companyId, groupBy),
        bucketedIssueCounts(db, companyId, groupBy, now),
        sidebarBadgeService(db).get(companyId),
        readQuotaAlert(db, companyId, now),
        resolveGitHubApiCredential(db, companyId).then((cred) => cred?.token ?? null).catch(() => null),
      ]);

      const [blockedRow] = await db
        .select({ count: sql<number>`count(*)` })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), eq(issues.scope, "board"), isNull(issues.hiddenAt), eq(issues.status, "blocked")));
      const [closedSinceRow] = await db
        .select({ count: sql<number>`count(*)` })
        .from(issues)
        .where(and(
          eq(issues.companyId, companyId),
          eq(issues.scope, "board"),
          isNull(issues.hiddenAt),
          inArray(issues.status, [...CLOSED_STATUSES]),
          sql`${closedAtExpr} >= ${sinceFrom.toISOString()}`,
        ));

      const getJson = buildHomeDashboardGitHubGetter(githubToken);
      const rows: HomeDashboardRow[] = await Promise.all(universe.map(async (bucket) => {
        const counts = bucketCounts.get(bucket.id) ?? EMPTY_BUCKET;
        const delivery: HomeDashboardDelivery = groupBy === "project"
          ? await readProjectDelivery({ repoUrl: bucket.repoUrl, getJson, now })
          : { repoAvailable: false, mergedPrCount7d: null, latestRelease: null, githubUnavailable: false };
        return {
          kind: groupBy,
          id: bucket.id,
          name: bucket.name,
          delivery,
          closed7d: counts.closed7d,
          open: counts.open,
          inProgress: counts.inProgress,
          blocked: counts.blocked,
          lastActivityAt: counts.lastActivityAt?.toISOString() ?? null,
        };
      }));

      return {
        companyId,
        counts: { pendingDecisions: badges.approvals, blockedTasks: Number(blockedRow?.count ?? 0) },
        groupBy,
        rows,
        since,
        sinceFrom: sinceFrom.toISOString(),
        closedTasksSince: Number(closedSinceRow?.count ?? 0),
        lastVisit: { previous: previousVisit?.toISOString() ?? null },
        quotaAlert,
      };
    },

    /** Records that this person just left the company home view (decision #7). */
    async recordVisit(companyId: string, userId: string, at: Date = new Date()): Promise<void> {
      await db
        .insert(userCompanyPreferences)
        .values({ companyId, userId, homeLastVisitedAt: at })
        .onConflictDoUpdate({
          target: [userCompanyPreferences.companyId, userCompanyPreferences.userId],
          set: { homeLastVisitedAt: at, updatedAt: at },
        });
    },
  };
}

export type HomeDashboardService = ReturnType<typeof homeDashboardService>;
