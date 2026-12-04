import { and, asc, eq, sql } from "drizzle-orm";
import {
  chatEndpointResources,
  chatEndpoints,
  issuePrCiWatches,
  issues,
  type Db,
} from "@paperclipai/db";
import type { IssueCommentPresentation } from "@paperclipai/shared";
import { HttpError } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "./activity-log.js";
import { githubBotRepositoryClient } from "./chat-github-client.js";
import { notifyDeliveryWork, DELIVERY_QUEUES } from "./delivery-work-notifications.js";
import {
  executeIssuePostCommitActions,
  issueService,
  type IssuePostCommitAction,
} from "./issues.js";

/**
 * Native CI watch for a pull request attached to an issue (MON-1168).
 *
 * An agent that pushed a PR attaches it to its issue, moves the issue to
 * `in_review` and ends its run. Microvac then polls the PR's check-runs through
 * the company's GitHub App connection — no agent run, no LLM — and, once every
 * check-run on the PR head has completed, posts a system comment, moves the
 * issue back to `in_progress` and wakes the assignee through the same
 * `issue_commented` wake a board comment would use. A PR that is merged or
 * closed before the CI concludes, a repository Microvac cannot read, or a watch
 * that outlives its budget ends as an `anomaly`, which also comments and wakes,
 * so an assignee never waits forever.
 */

export const PR_CI_WATCH_POLL_MS = 45_000;
export const PR_CI_WATCH_MAX_BACKOFF_MS = 15 * 60_000;
/** A head with no check-run at all after this long is treated as "no CI configured". */
export const PR_CI_WATCH_NO_CHECKS_GRACE_MS = 20 * 60_000;
/** Hard ceiling so a stuck CI or a long outage still ends with a wake. */
export const PR_CI_WATCH_MAX_DURATION_MS = 24 * 60 * 60_000;
/** Microvac's own review check follows an agent review, not the CI; it never gates the watch. */
const OWN_REVIEW_CHECK_NAME = "Paperclip Review";
const PASSING_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);
const MAX_CHECK_RUN_PAGES = 5;
const ACTOR_ID = "pr_ci_watch";

export type PullRequestCoordinates = { owner: string; repo: string; number: number };

/** GET a path relative to `/repos/{owner}/{repo}` with the company's GitHub App token. */
export type PrCiGitHubRequest = <T>(path: string) => Promise<T>;
export type PrCiGitHubResolver = (companyId: string, owner: string, repo: string) => Promise<PrCiGitHubRequest>;

type PrCiWakeupOptions = {
  source?: "timer" | "assignment" | "on_demand" | "automation";
  triggerDetail?: "manual" | "ping" | "callback" | "system";
  reason?: string | null;
  payload?: Record<string, unknown> | null;
  idempotencyKey?: string | null;
  requestedByActorType?: "user" | "agent" | "system";
  requestedByActorId?: string | null;
  contextSnapshot?: Record<string, unknown>;
  issueStateGuard?: { statuses: string[]; assigneeAgentId: string };
};
export type PrCiWakeup = (agentId: string, opts?: PrCiWakeupOptions) => Promise<unknown>;

export type PrCiWatchScheduleEntry = { id: string; companyId: string; dueAt: number };

type WatchRow = typeof issuePrCiWatches.$inferSelect;
type CheckRun = { id: number; name: string; status: string; conclusion: string | null; html_url?: string | null };
type PullRequest = { state: string; merged?: boolean; merged_at?: string | null; html_url?: string; head: { sha: string } };

/** The repository is not reachable by any GitHub App connection of the company: retrying will not help. */
export class PrCiWatchUnavailableError extends Error {}

const PULL_REQUEST_URL = /^https:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)(?:[/?#].*)?$/i;
const NAME = /^[A-Za-z0-9_.-]+$/;

/** Accepts `https://github.com/{owner}/{repo}/pull/{n}` or `{owner}/{repo}#{n}`. */
export function parsePullRequestReference(value: string): PullRequestCoordinates | null {
  const text = value.trim();
  const url = PULL_REQUEST_URL.exec(text);
  const short = url ? null : /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([1-9][0-9]*)$/.exec(text);
  const match = url ?? short;
  if (!match) return null;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  if (!NAME.test(match[1]!) || !NAME.test(match[2]!) || match[2] === "." || match[2] === "..") return null;
  return { owner: match[1]!, repo: match[2]!, number };
}

export function pullRequestUrl(reference: PullRequestCoordinates) {
  return `https://github.com/${reference.owner}/${reference.repo}/pull/${reference.number}`;
}

/**
 * Resolve the read client through the company's existing GitHub App
 * connection (chat endpoint + repository resource), exactly as the GitHub
 * review and check services do. Nothing here mints a separate client.
 */
export function githubAppPrCiResolver(db: Db, fetchImpl: typeof fetch = fetch): PrCiGitHubResolver {
  return async (companyId, owner, repo) => {
    const repositoryId = sql<string | null>`${chatEndpointResources.metadata}->>'providerRepositoryId'`;
    const rows = await db
      .select({ endpointId: chatEndpoints.id, repositoryId, availability: chatEndpointResources.availability })
      .from(chatEndpointResources)
      .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatEndpointResources.endpointId))
      .where(and(
        eq(chatEndpointResources.companyId, companyId),
        eq(chatEndpoints.companyId, companyId),
        eq(chatEndpoints.provider, "github"),
        eq(chatEndpointResources.type, "repository"),
        eq(chatEndpointResources.providerResourceId, `${owner}/${repo}`.toLowerCase()),
      ))
      .orderBy(asc(chatEndpoints.createdAt));
    const candidates = rows
      .filter((row): row is typeof row & { repositoryId: string } => typeof row.repositoryId === "string" && /^[1-9][0-9]*$/.test(row.repositoryId))
      .sort((a, b) => Number(b.availability === "available") - Number(a.availability === "available"));
    if (candidates.length === 0) {
      throw new PrCiWatchUnavailableError(`No GitHub App connection of this company covers ${owner}/${repo}.`);
    }
    const prefix = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        const github = await githubBotRepositoryClient(db, companyId, candidate.endpointId, candidate.repositoryId, fetchImpl);
        return <T>(path: string) => github<T>(`${prefix}${path}`);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  };
}

type Outcome = {
  status: "completed" | "anomaly";
  conclusion: "success" | "failure" | "pr_closed" | "pr_merged" | "no_checks" | "timed_out" | "unavailable";
  title: string;
  tone: IssueCommentPresentation["tone"];
  body: string;
};

function shortSha(sha: string | null | undefined) {
  return sha ? sha.slice(0, 7) : "unknown";
}

function escapeLinkText(text: string) {
  return text.replace(/[[\]\\]/g, (char) => `\\${char}`);
}

function checkLine(check: CheckRun) {
  const label = check.html_url ? `[${escapeLinkText(check.name)}](${check.html_url})` : check.name;
  return `- ${label} — ${check.conclusion ?? check.status}`;
}

export function describeCiConclusion(reference: PullRequestCoordinates, headSha: string, checks: CheckRun[]): Outcome {
  const failed = checks.filter((check) => !PASSING_CONCLUSIONS.has(check.conclusion ?? ""));
  const pr = `[${reference.owner}/${reference.repo}#${reference.number}](${pullRequestUrl(reference)})`;
  if (failed.length === 0) {
    return {
      status: "completed",
      conclusion: "success",
      title: "CI passed",
      tone: "success",
      body: [
        `✅ CI passed for ${pr} at \`${shortSha(headSha)}\`: all ${checks.length} check${checks.length === 1 ? "" : "s"} succeeded.`,
        "",
        ...checks.map(checkLine),
        "",
        "Microvac watched this CI while no run was active and now hands the task back to you.",
      ].join("\n"),
    };
  }
  const names = failed.map((check) => check.name);
  const title = `CI failed: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` (+${names.length - 3})` : ""}`;
  return {
    status: "completed",
    conclusion: "failure",
    title: title.length > 160 ? `${title.slice(0, 159)}…` : title,
    tone: "danger",
    body: [
      `❌ CI failed for ${pr} at \`${shortSha(headSha)}\`: ${failed.length} of ${checks.length} check${checks.length === 1 ? "" : "s"} did not succeed.`,
      "",
      "Failed:",
      ...failed.map(checkLine),
      "",
      "Microvac watched this CI while no run was active and now hands the task back to you to fix the failing job.",
    ].join("\n"),
  };
}

function anomaly(reference: PullRequestCoordinates, conclusion: Outcome["conclusion"], detail: string): Outcome {
  const pr = `[${reference.owner}/${reference.repo}#${reference.number}](${pullRequestUrl(reference)})`;
  const titles: Partial<Record<Outcome["conclusion"], string>> = {
    pr_merged: "CI watch stopped: PR merged",
    pr_closed: "CI watch stopped: PR closed",
    no_checks: "CI watch stopped: no checks reported",
    timed_out: "CI watch stopped: timed out",
    unavailable: "CI watch stopped: PR unreadable",
  };
  return {
    status: "anomaly",
    conclusion,
    title: titles[conclusion] ?? "CI watch stopped",
    tone: "warning",
    body: [
      `⚠️ Microvac stopped watching the CI of ${pr} without a CI result: ${detail}`,
      "",
      "The task is handed back to you so it does not wait forever. Check the pull request and decide the next step.",
    ].join("\n"),
  };
}

function providerStatus(error: unknown) {
  if (!(error instanceof HttpError) || !error.details || typeof error.details !== "object") return null;
  const value = (error.details as { providerStatus?: unknown }).providerStatus;
  return typeof value === "number" ? value : null;
}

function retryAfterMs(error: unknown) {
  if (!(error instanceof HttpError) || !error.details || typeof error.details !== "object") return 0;
  const value = (error.details as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function prCiWatchBackoffMs(failureCount: number, error?: unknown) {
  const exponential = Math.min(PR_CI_WATCH_MAX_BACKOFF_MS, PR_CI_WATCH_POLL_MS * 2 ** Math.max(0, failureCount - 1));
  return Math.min(PR_CI_WATCH_MAX_DURATION_MS, Math.max(exponential, retryAfterMs(error)));
}

export function prCiWatchService(db: Db, deps: {
  wakeup?: PrCiWakeup;
  resolveGitHub?: PrCiGitHubResolver;
  now?: () => Date;
} = {}) {
  const issuesSvc = issueService(db);
  const now = deps.now ?? (() => new Date());
  const resolveGitHub = deps.resolveGitHub ?? githubAppPrCiResolver(db);

  /**
   * Attach a PR to an issue and start (or restart) its CI watch. An active
   * watch on the same issue is cancelled first: the latest PR is the one the
   * agent waits for.
   */
  async function watchPullRequest(input: {
    companyId: string;
    issueId: string;
    reference: PullRequestCoordinates;
    requestedByAgentId?: string | null;
    requestedByUserId?: string | null;
  }) {
    return db.transaction(async (tx) => {
      const at = now();
      await tx
        .update(issuePrCiWatches)
        .set({ status: "cancelled", completedAt: at, updatedAt: at })
        .where(and(
          eq(issuePrCiWatches.companyId, input.companyId),
          eq(issuePrCiWatches.issueId, input.issueId),
          eq(issuePrCiWatches.status, "watching"),
        ));
      const [watch] = await tx
        .insert(issuePrCiWatches)
        .values({
          companyId: input.companyId,
          issueId: input.issueId,
          owner: input.reference.owner,
          repo: input.reference.repo,
          prNumber: input.reference.number,
          status: "watching",
          nextPollAt: at,
          requestedByAgentId: input.requestedByAgentId ?? null,
          requestedByUserId: input.requestedByUserId ?? null,
          createdAt: at,
          updatedAt: at,
        })
        .returning();
      await notifyDeliveryWork(tx, DELIVERY_QUEUES.prCiWatches, input.companyId);
      return watch!;
    });
  }

  async function schedule(companyId?: string): Promise<PrCiWatchScheduleEntry[]> {
    const rows = await db
      .select({ id: issuePrCiWatches.id, companyId: issuePrCiWatches.companyId, nextPollAt: issuePrCiWatches.nextPollAt })
      .from(issuePrCiWatches)
      .where(and(
        eq(issuePrCiWatches.status, "watching"),
        companyId ? eq(issuePrCiWatches.companyId, companyId) : undefined,
      ))
      .orderBy(asc(issuePrCiWatches.nextPollAt), asc(issuePrCiWatches.id));
    return rows.map((row) => ({ id: row.id, companyId: row.companyId, dueAt: row.nextPollAt.getTime() }));
  }

  async function listWatches(issueId: string) {
    return db.select().from(issuePrCiWatches).where(eq(issuePrCiWatches.issueId, issueId))
      .orderBy(asc(issuePrCiWatches.createdAt));
  }

  async function listCheckRuns(request: PrCiGitHubRequest, headSha: string) {
    const runs: CheckRun[] = [];
    for (let page = 1; page <= MAX_CHECK_RUN_PAGES; page++) {
      const response = await request<{ total_count?: number; check_runs?: CheckRun[] }>(
        `/commits/${encodeURIComponent(headSha)}/check-runs?filter=latest&per_page=100&page=${page}`,
      );
      const batch = response.check_runs ?? [];
      runs.push(...batch);
      if (batch.length < 100 || runs.length >= (response.total_count ?? 0)) break;
    }
    return runs.filter((run) => run.name !== OWN_REVIEW_CHECK_NAME);
  }

  async function reschedule(watch: WatchRow, patch: Partial<typeof issuePrCiWatches.$inferInsert>, delayMs: number) {
    const at = now();
    const nextPollAt = new Date(at.getTime() + delayMs);
    await db
      .update(issuePrCiWatches)
      .set({ ...patch, lastPolledAt: at, nextPollAt, updatedAt: at })
      .where(and(eq(issuePrCiWatches.id, watch.id), eq(issuePrCiWatches.status, "watching")));
    return nextPollAt.getTime();
  }

  async function conclude(watch: WatchRow, outcome: Outcome, headSha: string | null) {
    const publications: ActivityPublication[] = [];
    const postCommitActions: IssuePostCommitAction[] = [];
    const concluded = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(issuePrCiWatches)
        .where(eq(issuePrCiWatches.id, watch.id)).for("update");
      if (!current || current.status !== "watching") return null;
      const [issue] = await tx
        .select({ id: issues.id, companyId: issues.companyId, status: issues.status, assigneeAgentId: issues.assigneeAgentId })
        .from(issues)
        .where(eq(issues.id, watch.issueId))
        .for("update");
      if (!issue) return null;
      const previousStatus: string = issue.status;
      let status: string = issue.status;
      if (issue.status === "in_review") {
        // A savepoint keeps the CI result even when an issue policy refuses
        // the transition: the comment and the wake still reach the assignee.
        try {
          await tx.transaction(async (savepoint) => {
            const updated = await issuesSvc.update(issue.id, { status: "in_progress" }, savepoint, publications, postCommitActions);
            if (updated) status = updated.status;
          });
        } catch (error) {
          logger.warn({ err: error, issueId: issue.id, watchId: watch.id }, "PR CI watch could not move the issue back to in_progress");
        }
      }
      const comment = await issuesSvc.addComment(issue.id, outcome.body, {}, {
        authorType: "system",
        presentation: { kind: "system_notice", tone: outcome.tone, title: outcome.title, detailsDefaultOpen: true },
      }, tx);
      const at = now();
      await tx.update(issuePrCiWatches).set({
        status: outcome.status,
        conclusion: outcome.conclusion,
        headSha: headSha ?? current.headSha,
        resultCommentId: comment.id,
        lastPolledAt: at,
        completedAt: at,
        updatedAt: at,
      }).where(eq(issuePrCiWatches.id, watch.id));
      await logActivity(tx as unknown as Db, {
        companyId: issue.companyId,
        actorType: "system",
        actorId: ACTOR_ID,
        action: "issue.pr_ci_watch_concluded",
        entityType: "issue",
        entityId: issue.id,
        details: {
          source: "pr_ci_watch",
          watchId: watch.id,
          pullRequest: `${watch.owner}/${watch.repo}#${watch.prNumber}`,
          headSha: headSha ?? current.headSha,
          status: outcome.status,
          conclusion: outcome.conclusion,
          commentId: comment.id,
          previousStatus,
          issueStatus: status,
        },
      }, publications);
      return { issue: { ...issue, status }, comment };
    });
    if (!concluded) return;
    for (const publication of publications) publishActivity(publication);
    await executeIssuePostCommitActions(db, postCommitActions);
    const agentId = concluded.issue.assigneeAgentId;
    if (!agentId || !deps.wakeup) return;
    // Same wake a board comment on the issue produces (routes/issues.ts comment
    // path): reason `issue_commented`, the comment as `wakeCommentId`.
    await deps.wakeup(agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_commented",
      payload: { issueId: concluded.issue.id, commentId: concluded.comment.id, mutation: "comment", prCiWatchId: watch.id },
      idempotencyKey: `pr-ci-watch:${watch.id}`,
      requestedByActorType: "system",
      requestedByActorId: ACTOR_ID,
      contextSnapshot: {
        issueId: concluded.issue.id,
        taskId: concluded.issue.id,
        commentId: concluded.comment.id,
        wakeCommentId: concluded.comment.id,
        source: "issue.comment",
        wakeReason: "issue_commented",
        prCiWatch: { id: watch.id, status: outcome.status, conclusion: outcome.conclusion },
      },
      issueStateGuard: { statuses: ["todo", "in_progress", "in_review", "blocked"], assigneeAgentId: agentId },
    }).catch((error: unknown) => logger.warn({ err: error, issueId: concluded.issue.id, watchId: watch.id },
      "PR CI watch could not wake the assignee"));
  }

  /** One poll. Returns the next due time, or null once the watch is terminal. */
  async function checkWatch(id: string): Promise<number | null> {
    const [watch] = await db.select().from(issuePrCiWatches).where(eq(issuePrCiWatches.id, id));
    if (!watch || watch.status !== "watching") return null;
    const reference = { owner: watch.owner, repo: watch.repo, number: watch.prNumber };
    const [issue] = await db.select({ status: issues.status }).from(issues).where(eq(issues.id, watch.issueId));
    if (!issue || issue.status === "done" || issue.status === "cancelled") {
      const at = now();
      await db.update(issuePrCiWatches).set({ status: "cancelled", completedAt: at, updatedAt: at })
        .where(and(eq(issuePrCiWatches.id, watch.id), eq(issuePrCiWatches.status, "watching")));
      return null;
    }
    const at = now().getTime();
    if (at - watch.createdAt.getTime() >= PR_CI_WATCH_MAX_DURATION_MS) {
      await conclude(watch, anomaly(reference, "timed_out",
        `the CI did not finish within ${Math.round(PR_CI_WATCH_MAX_DURATION_MS / 3_600_000)} hours${watch.lastError ? ` (last error: ${watch.lastError})` : ""}.`), watch.headSha);
      return null;
    }
    try {
      const request = await resolveGitHub(watch.companyId, watch.owner, watch.repo);
      const pull = await request<PullRequest>(`/pulls/${watch.prNumber}`);
      const headSha = pull.head?.sha ?? null;
      if (pull.merged === true || pull.merged_at) {
        await conclude(watch, anomaly(reference, "pr_merged",
          `the pull request was merged at \`${shortSha(headSha)}\` before its CI finished.`), headSha);
        return null;
      }
      if (pull.state === "closed") {
        await conclude(watch, anomaly(reference, "pr_closed",
          `the pull request was closed without merge at \`${shortSha(headSha)}\` before its CI finished.`), headSha);
        return null;
      }
      if (!headSha) throw new Error("GitHub returned a pull request without a head commit");
      const headChanged = headSha !== watch.headSha;
      const headSeenAt = headChanged || !watch.headShaSeenAt ? new Date(at) : watch.headShaSeenAt;
      const headPatch = { headSha, headShaSeenAt: headSeenAt, failureCount: 0, lastError: null };
      const checks = await listCheckRuns(request, headSha);
      if (checks.length === 0) {
        if (at - headSeenAt.getTime() >= PR_CI_WATCH_NO_CHECKS_GRACE_MS) {
          await conclude(watch, anomaly(reference, "no_checks",
            `GitHub reported no check-run for \`${shortSha(headSha)}\` within ${Math.round(PR_CI_WATCH_NO_CHECKS_GRACE_MS / 60_000)} minutes.`), headSha);
          return null;
        }
        return reschedule(watch, headPatch, PR_CI_WATCH_POLL_MS);
      }
      if (checks.some((check) => check.status !== "completed")) {
        return reschedule(watch, headPatch, PR_CI_WATCH_POLL_MS);
      }
      await conclude(watch, describeCiConclusion(reference, headSha, checks), headSha);
      return null;
    } catch (error) {
      const status = providerStatus(error);
      if (error instanceof PrCiWatchUnavailableError || status === 404) {
        await conclude(watch, anomaly(reference, "unavailable", error instanceof PrCiWatchUnavailableError
          ? error.message
          : "GitHub answered not-found for this pull request with the company's GitHub App credentials."), watch.headSha);
        return null;
      }
      const failureCount = watch.failureCount + 1;
      const message = error instanceof Error ? error.message : String(error);
      logger.warn({ err: error, watchId: watch.id, failureCount }, "PR CI watch poll failed; backing off");
      return reschedule(watch, { failureCount, lastError: message.slice(0, 500) }, prCiWatchBackoffMs(failureCount, error));
    }
  }

  return { watchPullRequest, schedule, checkWatch, listWatches };
}
