import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, heartbeatRuns, issueComments, issueWorkProducts } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { redactQuarantinedBodyForHigherTrust } from "../../services/source-trust.js";
import {
  RECENT_PULL_REQUESTS_LIMIT,
  RECENT_RUN_COMMENT_MAX_CHARS,
  RECENT_RUNS_LIMIT,
  type RecentIssueRunsContext,
  type RecentPullRequest,
} from "./render.js";

const PULL_REQUEST_STATES = new Set(["open", "draft", "merged", "closed"]);

/**
 * The task's last runs (the current one excluded), each with the last comment
 * its agent wrote, and the task's linked pull requests. Three bounded reads,
 * each scoped to the company and the task and served by an index:
 * runs by heartbeat_runs_company_issue_created_idx, comments by
 * issue_comments_company_issue_created_at_idx, pull requests by
 * issue_work_products_company_issue_type_idx.
 */
export async function loadRecentIssueRuns(db: Db, input: {
  companyId: string;
  issueId: string;
  currentRunId: string;
  exposeLowTrustRaw: boolean;
}): Promise<RecentIssueRunsContext> {
  const { companyId, issueId } = input;
  const [runs, pullRequests] = await Promise.all([
    db
      .select({
        id: heartbeatRuns.id,
        agentName: agents.name,
        status: heartbeatRuns.status,
        errorCode: heartbeatRuns.errorCode,
        startedAt: heartbeatRuns.startedAt,
        finishedAt: heartbeatRuns.finishedAt,
      })
      .from(heartbeatRuns)
      .leftJoin(agents, and(eq(agents.id, heartbeatRuns.agentId), eq(agents.companyId, heartbeatRuns.companyId)))
      .where(and(
        eq(heartbeatRuns.companyId, companyId),
        eq(heartbeatRuns.issueId, issueId),
        ne(heartbeatRuns.id, input.currentRunId),
        // A run that never started did nothing worth reporting.
        isNotNull(heartbeatRuns.startedAt),
      ))
      .orderBy(desc(heartbeatRuns.createdAt), desc(heartbeatRuns.id))
      .limit(RECENT_RUNS_LIMIT),
    db
      .select({
        title: issueWorkProducts.title,
        url: issueWorkProducts.url,
        status: issueWorkProducts.status,
        state: sql<string | null>`${issueWorkProducts.metadata} ->> 'state'`,
        repo: sql<string | null>`coalesce(${issueWorkProducts.metadata} ->> 'repo', ${issueWorkProducts.metadata} ->> 'repository')`,
        number: sql<string | null>`${issueWorkProducts.metadata} ->> 'number'`,
      })
      .from(issueWorkProducts)
      .where(and(
        eq(issueWorkProducts.companyId, companyId),
        eq(issueWorkProducts.issueId, issueId),
        eq(issueWorkProducts.type, "pull_request"),
        ne(issueWorkProducts.status, "archived"),
      ))
      .orderBy(desc(issueWorkProducts.updatedAt), desc(issueWorkProducts.id))
      .limit(RECENT_PULL_REQUESTS_LIMIT),
  ]);
  const runIds = runs.map((run) => run.id);
  const comments = runIds.length === 0 ? [] : await db
    .selectDistinctOn([issueComments.createdByRunId], {
      runId: issueComments.createdByRunId,
      // Only the head of the body reaches the prompt; never read a whole log-sized comment.
      body: sql<string>`left(${issueComments.body}, ${RECENT_RUN_COMMENT_MAX_CHARS * 2})`,
      sourceTrust: issueComments.sourceTrust,
    })
    .from(issueComments)
    .where(and(
      eq(issueComments.companyId, companyId),
      eq(issueComments.issueId, issueId),
      inArray(issueComments.createdByRunId, runIds),
      isNotNull(issueComments.authorAgentId),
      isNull(issueComments.deletedAt),
    ))
    .orderBy(issueComments.createdByRunId, desc(issueComments.createdAt), desc(issueComments.id));
  const lastComment = new Map(comments.map((row) =>
    [row.runId, (input.exposeLowTrustRaw ? row : redactQuarantinedBodyForHigherTrust(row)).body] as const));
  return {
    runs: runs.map((run) => ({ ...run, lastComment: lastComment.get(run.id) ?? null })),
    pullRequests: pullRequests.map((pr): RecentPullRequest => {
      const number = pr.number !== null && /^\d+$/.test(pr.number) ? Number(pr.number) : null;
      return {
        title: pr.title,
        url: pr.url,
        state: pr.state && PULL_REQUEST_STATES.has(pr.state) ? pr.state : pr.status,
        repo: pr.repo,
        number,
      };
    }),
  };
}

/** Best effort: a failed read leaves the section out rather than failing the wake. */
export async function loadRecentIssueRunsSafely(
  db: Db,
  input: Parameters<typeof loadRecentIssueRuns>[1],
): Promise<RecentIssueRunsContext | null> {
  try {
    return await loadRecentIssueRuns(db, input);
  } catch (err) {
    logger.warn({ err, issueId: input.issueId, runId: input.currentRunId }, "recent runs context unavailable");
    return null;
  }
}
