import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  companies,
  createDb,
  issueComments,
  issuePrCiWatches,
  issues,
} from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import { unprocessable } from "../errors.js";
import {
  PR_CI_WATCH_MAX_DURATION_MS,
  PR_CI_WATCH_NO_CHECKS_GRACE_MS,
  PR_CI_WATCH_POLL_MS,
  parsePullRequestReference,
  prCiWatchBackoffMs,
  prCiWatchService,
  type PrCiGitHubResolver,
} from "../services/pr-ci-watch.js";
import { registerPrCiWatchWork } from "../services/pr-ci-watch-work.js";
import { DELIVERY_QUEUES } from "../services/delivery-work-notifications.js";

describe("parsePullRequestReference", () => {
  it("accepts a GitHub PR URL or owner/repo#number", () => {
    expect(parsePullRequestReference("https://github.com/microvac-ai/microvac/pull/42")).toEqual({ owner: "microvac-ai", repo: "microvac", number: 42 });
    expect(parsePullRequestReference("https://github.com/microvac-ai/microvac/pull/42/checks")).toEqual({ owner: "microvac-ai", repo: "microvac", number: 42 });
    expect(parsePullRequestReference(" microvac-ai/microvac#7 ")).toEqual({ owner: "microvac-ai", repo: "microvac", number: 7 });
  });

  it("rejects other hosts, issues and malformed values", () => {
    expect(parsePullRequestReference("https://gitlab.com/a/b/pull/1")).toBeNull();
    expect(parsePullRequestReference("https://github.com/a/b/issues/1")).toBeNull();
    expect(parsePullRequestReference("https://github.com/a/b/pull/0")).toBeNull();
    expect(parsePullRequestReference("a/..#3")).toBeNull();
    expect(parsePullRequestReference("not a pr")).toBeNull();
  });
});

describe("prCiWatchBackoffMs", () => {
  it("doubles from the poll interval, caps, and honors GitHub retry-after", () => {
    expect(prCiWatchBackoffMs(1)).toBe(PR_CI_WATCH_POLL_MS);
    expect(prCiWatchBackoffMs(2)).toBe(PR_CI_WATCH_POLL_MS * 2);
    expect(prCiWatchBackoffMs(50)).toBe(15 * 60_000);
    const rateLimited = unprocessable("GitHub rejected this operation (HTTP 403).", {
      code: "github_bot_rate_limited", providerStatus: 403, retryable: true, retryAfterMs: 30 * 60_000,
    });
    expect(prCiWatchBackoffMs(1, rateLimited)).toBe(30 * 60_000);
  });
});

describe("registerPrCiWatchWork", () => {
  it("drives due watches through the scoped deadline scheduler without any agent run", async () => {
    const registered: { current: { queue: string; task: { run(signal: AbortSignal): Promise<void>; nextRunAt(): number | null } } | null } = { current: null };
    const coordinator = {
      register: vi.fn((queue: string, task: never) => {
        registered.current = { queue, task };
        return { wake: vi.fn(), stop: vi.fn(), runNow: vi.fn() };
      }),
    };
    const later = Date.now() + PR_CI_WATCH_POLL_MS;
    const service = {
      schedule: vi.fn(async () => [
        { id: "due", companyId: "company-1", dueAt: Date.now() - 1 },
        { id: "later", companyId: "company-1", dueAt: later },
      ]),
      checkWatch: vi.fn(async () => later + 1),
    };
    registerPrCiWatchWork(coordinator as never, service, () => true);
    expect(registered.current!.queue).toBe(DELIVERY_QUEUES.prCiWatches);
    await registered.current!.task.run(new AbortController().signal);
    expect(service.schedule).toHaveBeenCalledWith(undefined);
    expect(service.checkWatch.mock.calls).toEqual([["due"]]);
    expect(registered.current!.task.nextRunAt()).toBeGreaterThanOrEqual(later);
  });
});

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

type FakeCheck = { id: number; name: string; status: string; conclusion: string | null; html_url?: string };
type FakePull = { state: string; merged?: boolean; merged_at?: string | null; head: { sha: string } };

function fakeGitHub(state: { pull: FakePull; checks: FakeCheck[]; error?: unknown }) {
  const calls: string[] = [];
  const resolver: PrCiGitHubResolver = async (_companyId, owner, repo) => {
    return async <T>(path: string) => {
      calls.push(`${owner}/${repo}${path}`);
      if (state.error) throw state.error;
      if (path.startsWith("/pulls/")) return state.pull as T;
      if (path.includes("/check-runs")) return { total_count: state.checks.length, check_runs: state.checks } as T;
      throw new Error(`unexpected path ${path}`);
    };
  };
  return { resolver, calls };
}

describeEmbeddedPostgres("PR CI watch (MON-1168)", () => {
  let fixture: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    fixture = await startEmbeddedPostgresTestDatabase("paperclip-pr-ci-watch-");
    db = createDb(fixture.connectionString);
  }, 60_000);

  afterEach(async () => {
    await db.delete(issuePrCiWatches);
    await db.delete(issueComments);
    await db.delete(activityLog);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await fixture?.cleanup();
  });

  async function seed(status = "in_review") {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const prefix = `C${companyId.replace(/-/g, "").slice(0, 5).toUpperCase()}`;
    await db.insert(companies).values({ id: companyId, name: "CI Co", issuePrefix: prefix, requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Coder", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Ship the feature", status, priority: "medium",
      assigneeAgentId: agentId, issueNumber: 1, identifier: `${prefix}-1`,
    });
    return { companyId, agentId, issueId };
  }

  const reference = { owner: "microvac-ai", repo: "microvac", number: 42 };

  async function issueState(issueId: string) {
    const [issue] = await db.select().from(issues).where(eq(issues.id, issueId));
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
    const [watch] = await db.select().from(issuePrCiWatches).where(eq(issuePrCiWatches.issueId, issueId));
    return { issue: issue!, comments, watch: watch! };
  }

  it("green: all checks succeed → green system comment, issue back to in_progress, watch completed, assignee woken", async () => {
    const { companyId, agentId, issueId } = await seed();
    const github = fakeGitHub({
      pull: { state: "open", merged: false, head: { sha: "abc1234def" } },
      checks: [
        { id: 1, name: "test", status: "completed", conclusion: "success", html_url: "https://github.com/microvac-ai/microvac/runs/1" },
        { id: 2, name: "lint", status: "completed", conclusion: "skipped", html_url: "https://github.com/microvac-ai/microvac/runs/2" },
        { id: 3, name: "Paperclip Review", status: "in_progress", conclusion: null },
      ],
    });
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference, requestedByAgentId: agentId });
    expect((await svc.schedule(companyId)).map((entry) => entry.id)).toEqual([watch.id]);

    expect(await svc.checkWatch(watch.id)).toBeNull();

    const state = await issueState(issueId);
    expect(state.issue.status).toBe("in_progress");
    expect(state.watch).toMatchObject({ status: "completed", conclusion: "success", headSha: "abc1234def" });
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]).toMatchObject({ authorType: "system", authorAgentId: null, authorUserId: null });
    expect(state.comments[0]!.presentation).toMatchObject({ kind: "system_notice", tone: "success", title: "CI passed" });
    expect(state.comments[0]!.body).toContain("CI passed for [microvac-ai/microvac#42]");
    expect(state.comments[0]!.body).toContain("all 2 checks succeeded");
    expect(state.watch.resultCommentId).toBe(state.comments[0]!.id);
    expect(github.calls).toEqual([
      "microvac-ai/microvac/pulls/42",
      "microvac-ai/microvac/commits/abc1234def/check-runs?filter=latest&per_page=100&page=1",
    ]);
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({
      reason: "issue_commented",
      payload: expect.objectContaining({ issueId, commentId: state.comments[0]!.id, mutation: "comment" }),
      contextSnapshot: expect.objectContaining({ issueId, wakeCommentId: state.comments[0]!.id, wakeReason: "issue_commented" }),
    }));
    expect(await svc.schedule(companyId)).toEqual([]);
    expect(await svc.checkWatch(watch.id)).toBeNull();
    expect(wakeup).toHaveBeenCalledTimes(1);
  });

  it("red: a failed check → red system comment naming the job and its link, issue back to in_progress, watch completed", async () => {
    const { companyId, agentId, issueId } = await seed();
    const github = fakeGitHub({
      pull: { state: "open", merged: false, head: { sha: "fff0001aaa" } },
      checks: [
        { id: 1, name: "build", status: "completed", conclusion: "success", html_url: "https://github.com/microvac-ai/microvac/runs/10" },
        { id: 2, name: "server tests", status: "completed", conclusion: "failure", html_url: "https://github.com/microvac-ai/microvac/runs/11" },
      ],
    });
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference, requestedByAgentId: agentId });

    expect(await svc.checkWatch(watch.id)).toBeNull();

    const state = await issueState(issueId);
    expect(state.issue.status).toBe("in_progress");
    expect(state.watch).toMatchObject({ status: "completed", conclusion: "failure" });
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]!.authorType).toBe("system");
    expect(state.comments[0]!.presentation).toMatchObject({ tone: "danger", title: "CI failed: server tests" });
    expect(state.comments[0]!.body).toContain("1 of 2 checks did not succeed");
    expect(state.comments[0]!.body).toContain("[server tests](https://github.com/microvac-ai/microvac/runs/11) — failure");
    expect(state.comments[0]!.body).not.toContain("runs/10");
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({ reason: "issue_commented" }));
  });

  it("keeps polling while checks run, then concludes once they complete", async () => {
    const { companyId, issueId } = await seed();
    let now = new Date("2026-12-04T10:00:00.000Z");
    const state = {
      pull: { state: "open", merged: false, head: { sha: "1111111" } } as FakePull,
      checks: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] as FakeCheck[],
    };
    const github = fakeGitHub(state);
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver, now: () => now });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference });

    expect(await svc.checkWatch(watch.id)).toBe(now.getTime() + PR_CI_WATCH_POLL_MS);
    expect((await issueState(issueId)).watch).toMatchObject({ status: "watching", headSha: "1111111" });
    expect(wakeup).not.toHaveBeenCalled();
    expect((await issueState(issueId)).comments).toHaveLength(0);

    now = new Date(now.getTime() + PR_CI_WATCH_POLL_MS);
    state.checks = [{ id: 1, name: "test", status: "completed", conclusion: "success" }];
    expect(await svc.checkWatch(watch.id)).toBeNull();
    expect((await issueState(issueId)).watch.status).toBe("completed");
    expect(wakeup).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["merged", { state: "closed", merged: true, merged_at: "2026-12-04T10:00:00Z", head: { sha: "2222222" } }, "pr_merged", "was merged"],
    ["closed", { state: "closed", merged: false, merged_at: null, head: { sha: "3333333" } }, "pr_closed", "closed without merge"],
  ] as const)("anomaly: PR %s before the CI concluded → anomaly comment, assignee woken, watch anomaly", async (_label, pull, conclusion, text) => {
    const { companyId, agentId, issueId } = await seed();
    const github = fakeGitHub({ pull: { ...pull }, checks: [{ id: 1, name: "test", status: "queued", conclusion: null }] });
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference });

    expect(await svc.checkWatch(watch.id)).toBeNull();

    const state = await issueState(issueId);
    expect(state.watch).toMatchObject({ status: "anomaly", conclusion });
    expect(state.issue.status).toBe("in_progress");
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]!.authorType).toBe("system");
    expect(state.comments[0]!.presentation).toMatchObject({ tone: "warning" });
    expect(state.comments[0]!.body).toContain("stopped watching the CI");
    expect(state.comments[0]!.body).toContain(text);
    expect(github.calls.some((call) => call.includes("check-runs"))).toBe(false);
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({ reason: "issue_commented" }));
    expect(await svc.schedule(companyId)).toEqual([]);
  });

  it("anomaly: no check-run ever appears → ends after the grace period instead of waiting forever", async () => {
    const { companyId, agentId, issueId } = await seed();
    let now = new Date("2026-12-04T10:00:00.000Z");
    const github = fakeGitHub({ pull: { state: "open", merged: false, head: { sha: "4444444" } }, checks: [] });
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver, now: () => now });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference });

    expect(await svc.checkWatch(watch.id)).toBe(now.getTime() + PR_CI_WATCH_POLL_MS);
    now = new Date(now.getTime() + PR_CI_WATCH_NO_CHECKS_GRACE_MS);
    expect(await svc.checkWatch(watch.id)).toBeNull();
    expect((await issueState(issueId)).watch).toMatchObject({ status: "anomaly", conclusion: "no_checks" });
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({ reason: "issue_commented" }));
  });

  it("backs off on GitHub errors and still ends with a wake at the duration ceiling", async () => {
    const { companyId, agentId, issueId } = await seed();
    let now = new Date("2026-12-04T10:00:00.000Z");
    const state = {
      pull: { state: "open", merged: false, head: { sha: "5555555" } } as FakePull,
      checks: [] as FakeCheck[],
      error: unprocessable("GitHub is temporarily unavailable. Retry this operation.", { code: "github_bot_temporarily_unavailable", retryable: true }) as unknown,
    };
    const github = fakeGitHub(state);
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver, now: () => now });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference });

    expect(await svc.checkWatch(watch.id)).toBe(now.getTime() + PR_CI_WATCH_POLL_MS);
    expect(await svc.checkWatch(watch.id)).toBe(now.getTime() + PR_CI_WATCH_POLL_MS * 2);
    expect((await issueState(issueId)).watch).toMatchObject({ status: "watching", failureCount: 2 });
    expect(wakeup).not.toHaveBeenCalled();

    now = new Date(now.getTime() + PR_CI_WATCH_MAX_DURATION_MS);
    expect(await svc.checkWatch(watch.id)).toBeNull();
    const final = await issueState(issueId);
    expect(final.watch).toMatchObject({ status: "anomaly", conclusion: "timed_out" });
    expect(final.comments[0]!.body).toContain("GitHub is temporarily unavailable");
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({ reason: "issue_commented" }));
  });

  it("anomaly: repository not reachable by the company's GitHub App → comment and wake once", async () => {
    const { companyId, agentId, issueId } = await seed();
    const wakeup = vi.fn(async () => null);
    // Real resolver: no GitHub chat endpoint covers this repository in the seeded company.
    const svc = prCiWatchService(db, { wakeup });
    const watch = await svc.watchPullRequest({ companyId, issueId, reference });
    expect(await svc.checkWatch(watch.id)).toBeNull();
    const state = await issueState(issueId);
    expect(state.watch).toMatchObject({ status: "anomaly", conclusion: "unavailable" });
    expect(state.comments[0]!.body).toContain("No GitHub App connection of this company covers microvac-ai/microvac");
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({ reason: "issue_commented" }));
  });

  it("cancels the watch silently when the issue is closed meanwhile, and replaces an older watch on re-attach", async () => {
    const { companyId, issueId } = await seed();
    const github = fakeGitHub({ pull: { state: "open", head: { sha: "6666666" } }, checks: [] });
    const wakeup = vi.fn(async () => null);
    const svc = prCiWatchService(db, { wakeup, resolveGitHub: github.resolver });
    const first = await svc.watchPullRequest({ companyId, issueId, reference });
    const second = await svc.watchPullRequest({ companyId, issueId, reference: { ...reference, number: 43 } });
    const watches = await svc.listWatches(issueId);
    expect(watches.find((row) => row.id === first.id)?.status).toBe("cancelled");
    expect(watches.find((row) => row.id === second.id)?.status).toBe("watching");

    await db.update(issues).set({ status: "done" }).where(eq(issues.id, issueId));
    expect(await svc.checkWatch(second.id)).toBeNull();
    expect((await svc.listWatches(issueId)).find((row) => row.id === second.id)?.status).toBe("cancelled");
    expect(github.calls).toEqual([]);
    expect(wakeup).not.toHaveBeenCalled();
  });

  it("PATCH /issues/:id attaches the PR, moves the issue to in_review and starts the watch", async () => {
    const { companyId, issueId } = await seed("in_progress");
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "board", source: "local_implicit" };
      next();
    });
    app.use("/api", issueRoutes(db, {} as any, {}));
    app.use(errorHandler);

    const invalid = await request(app).patch(`/api/issues/${issueId}`).send({ pullRequestUrl: "https://example.com/x" });
    expect(invalid.status).toBe(400);
    expect(await db.select().from(issuePrCiWatches)).toEqual([]);

    const response = await request(app).patch(`/api/issues/${issueId}`)
      .send({ status: "in_review", pullRequestUrl: "https://github.com/microvac-ai/microvac/pull/42" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.status).toBe("in_review");
    expect(response.body.prCiWatch).toMatchObject({ status: "watching", pullRequestUrl: "https://github.com/microvac-ai/microvac/pull/42" });
    const [watch] = await db.select().from(issuePrCiWatches).where(eq(issuePrCiWatches.issueId, issueId));
    expect(watch).toMatchObject({ companyId, owner: "microvac-ai", repo: "microvac", prNumber: 42, status: "watching" });
  });
});
