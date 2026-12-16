// Watch plan end-to-end integration test (ADR 0037 / MON-1768, MON-1787):
// replays the MON-1762 scenario (grill-notes-watch-plan.md) end to end
// through the real check deciders (`pr_ci`, `pr_merge`, `workflow_on_sha`,
// `npm_version`) against a stateful fake GitHub and a fake npm registry — no
// stub deciders — proving the parent ticket's closing criterion:
//
//   CI red -> wake ; a new commit lands -> the plan restarts silently ;
//   CI green -> merge -> the release workflow run is cancelled by
//   concurrency then followed to the run that superseded it -> the npm
//   version is found -> the task closes `done` with no intermediate wake.
//
// Only the initial CI-red check wakes the assignee; everything after that
// (the silent restart, the merge, the followed workflow run, the npm lookup,
// the final close) produces zero further wakeups.

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { agentWakeupRequests, agents, companies, createDb, issues, microvacWatchPlans } from "@paperclipai/db";
import { __unregisterMonitorKindForTests as unregisterSharedKind, WATCH_PLAN_MONITOR_KIND } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { heartbeatService } from "../../services/heartbeat.js";
import { __unregisterMonitorKindForTests, registerMonitorKind, type MonitorKindDefinition } from "../monitor-registry.js";
import { createWatchPlanMonitorHook } from "./scheduler-hook.js";
import {
  createPrCiCheckDecider,
  createPrMergeCheckDecider,
  createWorkflowOnShaCheckDecider,
  createNpmVersionCheckDecider,
} from "./check-deciders.js";
import { createPausedPlanHeadPoller } from "./paused-plan-poll.js";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import type { PrCiCredential } from "../pr-ci-monitor/decide.js";
import type { NpmFetch } from "./npm-registry.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

const OWNER = "microvac-ai";
const REPO = "microvac";
const PR_NUMBER = 355;
const PR_URL = `https://github.com/${OWNER}/${REPO}/pull/${PR_NUMBER}`;
const SHA_OLD = "a".repeat(40);
const SHA_NEW = "b".repeat(40);
const MERGE_SHA = "c".repeat(40);
const SUPERSEDE_SHA = "d".repeat(40);
const TAG_COMMIT_SHA = "e".repeat(40);
const PACKAGE_NAME = "@microvac/core";
const DIST_TAG = "latest";
const NPM_VERSION = "0.2.0";
const WORKFLOW_NAME = "quality-release";
const BRANCH = "rc";
const REPO_PREFIX = `/repos/${OWNER}/${REPO}`;

const credential: PrCiCredential = { token: "tok", source: "company_secret" };

/** A stateful fake GitHub covering every endpoint the four real check deciders call. */
function createFakeGitHub() {
  const prState = { headSha: SHA_OLD as string, merged: false };
  const calls: string[] = [];
  const fetch: PrCiFetch = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${u.pathname}${u.search}`);
    const path = u.pathname;

    if (path === `${REPO_PREFIX}/pulls/${PR_NUMBER}` && method === "GET") {
      if (prState.merged) {
        return Response.json({ state: "closed", merged: true, merge_commit_sha: MERGE_SHA, head: { sha: prState.headSha } });
      }
      return Response.json({ state: "open", merged: false, head: { sha: prState.headSha }, mergeable: true, mergeable_state: "clean" });
    }
    if (path === `${REPO_PREFIX}/pulls/${PR_NUMBER}/merge` && method === "PUT") {
      prState.merged = true;
      return Response.json({ sha: MERGE_SHA, merged: true });
    }
    if (path === `${REPO_PREFIX}/commits/${SHA_OLD}/check-runs`) {
      return Response.json({ total_count: 1, check_runs: [{ id: 1, name: "test", status: "completed", conclusion: "failure" }] });
    }
    if (path === `${REPO_PREFIX}/commits/${SHA_OLD}/status`) {
      return Response.json({ statuses: [] });
    }
    if (path === `${REPO_PREFIX}/commits/${SHA_NEW}/check-runs`) {
      return Response.json({ total_count: 1, check_runs: [{ id: 2, name: "test", status: "completed", conclusion: "success" }] });
    }
    if (path === `${REPO_PREFIX}/commits/${SHA_NEW}/status`) {
      return Response.json({ statuses: [] });
    }
    if (path === `${REPO_PREFIX}/actions/runs`) {
      const headSha = u.searchParams.get("head_sha");
      if (headSha === MERGE_SHA) {
        // Direct lookup by the merge SHA: only the run cancelled by concurrency.
        return Response.json({
          workflow_runs: [{ id: 100, name: WORKFLOW_NAME, status: "completed", conclusion: "cancelled", head_sha: MERGE_SHA, html_url: "https://github.com/x/100" }],
        });
      }
      // Branch-wide listing (no head_sha filter): the cancelled run plus the
      // newer run that superseded it, on a later head that contains the merge.
      return Response.json({
        workflow_runs: [
          { id: 100, name: WORKFLOW_NAME, status: "completed", conclusion: "cancelled", head_sha: MERGE_SHA, html_url: "https://github.com/x/100" },
          { id: 101, name: WORKFLOW_NAME, status: "completed", conclusion: "success", head_sha: SUPERSEDE_SHA, html_url: "https://github.com/x/101" },
        ],
      });
    }
    if (path.startsWith(`${REPO_PREFIX}/compare/`)) {
      const [base, head] = decodeURIComponent(path.slice(`${REPO_PREFIX}/compare/`.length)).split("...");
      if (base === MERGE_SHA && (head === SUPERSEDE_SHA || head === TAG_COMMIT_SHA)) return Response.json({ status: "ahead" });
      return Response.json({ status: "diverged" });
    }
    if (path === `${REPO_PREFIX}/git/ref/tags/microvac-v${NPM_VERSION}`) {
      return Response.json({ object: { sha: TAG_COMMIT_SHA, type: "commit" } });
    }
    return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
  };
  return { fetch, prState, calls };
}

function createFakeNpm(): NpmFetch {
  return async () => Response.json({ "dist-tags": { [DIST_TAG]: NPM_VERSION } });
}

describeDb("watch plan MON-1762 end-to-end scenario (real deciders, simulated GitHub and npm)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-e2e-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(() => {
    __unregisterMonitorKindForTests(WATCH_PLAN_MONITOR_KIND);
    unregisterSharedKind(WATCH_PLAN_MONITOR_KIND);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seed() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const planId = randomUUID();
    const nextCheckAt = new Date("2026-12-15T12:00:00.000Z");
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const monitor = { nextCheckAt: nextCheckAt.toISOString(), scheduledBy: "assignee", kind: WATCH_PLAN_MONITOR_KIND, serviceName: "Watch plan", externalRef: planId };
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Watch Plan Bot", role: "engineer", status: "active", adapterType: "process",
      adapterConfig: { command: process.execPath, args: ["-e", ""], cwd: process.cwd() },
      runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true } }, permissions: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Ship the watch-plan release", status: "in_review", priority: "medium",
      assigneeAgentId: agentId, issueNumber: 1, identifier: `${prefix}-1`,
      executionPolicy: { mode: "normal", commentRequired: true, stages: [], monitor },
      executionState: {
        status: "idle", currentStageId: null, currentStageIndex: null, currentStageType: null, currentParticipant: null,
        returnAssignee: null, completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null,
        monitor: {
          status: "scheduled", nextCheckAt: nextCheckAt.toISOString(), lastTriggeredAt: null,
          attemptCount: 0, scheduledBy: "assignee", serviceName: "Watch plan",
          externalRef: planId, timeoutAt: null, maxAttempts: null, recoveryPolicy: null, clearedAt: null, clearReason: null,
        },
      },
      monitorNextCheckAt: nextCheckAt, monitorAttemptCount: 0, monitorScheduledBy: "assignee",
    });
    const checks = [
      { type: "pr_ci", params: { prUrl: PR_URL } },
      { type: "pr_merge", params: { prUrl: PR_URL } },
      { type: "workflow_on_sha", params: { prUrl: PR_URL, workflowName: WORKFLOW_NAME, branch: BRANCH } },
      { type: "npm_version", params: { prUrl: PR_URL, package: PACKAGE_NAME, distTag: DIST_TAG } },
    ];
    await db.insert(microvacWatchPlans).values({
      id: planId, companyId, issueId, status: "running", currentCheckIndex: 0,
      checks: checks.map((spec) => ({ ...spec, status: "pending" as const, outputs: null, attempts: [] })),
      outputs: {},
    });
    return { companyId, agentId, issueId, planId, nextCheckAt };
  }

  const wakeups = (agentId: string) => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId));
  const planRow = (planId: string) => db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.id, planId)).then((rows) => rows[0]);
  const issueRow = (issueId: string) => db.select().from(issues).where(eq(issues.id, issueId)).then((rows) => rows[0]);

  it("wakes once on red CI, silently restarts on a new commit, then closes done with no further wake", async () => {
    const { agentId, issueId, planId } = await seed();
    const github = createFakeGitHub();
    const npm = createFakeNpm();
    const resolveCredential = async () => credential;
    const heartbeat = heartbeatService(db);
    const hook = createWatchPlanMonitorHook(db, {
      checkDeciders: {
        pr_ci: createPrCiCheckDecider({ resolveCredential, fetch: github.fetch }),
        pr_merge: createPrMergeCheckDecider({ resolveCredential, fetch: github.fetch }),
        workflow_on_sha: createWorkflowOnShaCheckDecider({ resolveCredential, fetch: github.fetch }),
        npm_version: createNpmVersionCheckDecider({ resolveCredential, fetch: github.fetch, npmFetch: npm }),
      },
      pollPausedPlanHead: createPausedPlanHeadPoller({ resolveCredential, fetch: github.fetch }),
    });
    const definition: MonitorKindDefinition = {
      kind: WATCH_PLAN_MONITOR_KIND,
      evaluate: (claimed, input) => hook.evaluate(claimed, input as Parameters<typeof hook.evaluate>[1]),
      pendingSkipReason: "watch_plan_pending",
      mergedSkipReason: "watch_plan_passed",
      redactExternalRef: (value) => value,
    };
    registerMonitorKind(definition);

    const t0 = new Date("2026-12-15T12:01:00.000Z");

    // 1. CI is red on the pull request's current head: `pr_ci` fails, the
    // plan pauses at check 0, and the assignee is woken with a report.
    await heartbeat.tickIssueMonitors(t0);
    expect(await wakeups(agentId)).toHaveLength(1);
    let plan = await planRow(planId);
    expect(plan?.status).toBe("paused");
    expect(plan?.pausedReason).toMatch(/CI failed/);
    expect((await issueRow(issueId))?.status).toBe("in_review"); // untouched by the wake

    // 2. First paused poll: the head has not changed yet (no commit landed
    // between the failure and this poll), so the plan only learns the
    // baseline head and stays paused, with no new wake.
    const firstPoll = new Date(t0.getTime() + 6 * 60 * 1000);
    await heartbeat.tickIssueMonitors(firstPoll);
    plan = await planRow(planId);
    expect(plan?.status).toBe("paused");
    expect(plan?.headSha).toBe(SHA_OLD);
    expect(await wakeups(agentId)).toHaveLength(1);

    // 3. A new commit lands on the pull request (the CI fix), with green CI.
    github.prState.headSha = SHA_NEW;

    // 4. Second paused poll: the head changed, so the plan restarts silently
    // at check 0 — no wake for the restart itself.
    const secondPoll = new Date(firstPoll.getTime() + 6 * 60 * 1000);
    await heartbeat.tickIssueMonitors(secondPoll);
    plan = await planRow(planId);
    expect(plan?.status).toBe("running");
    expect(plan?.currentCheckIndex).toBe(0);
    expect(plan?.headSha).toBe(SHA_NEW);
    expect(await wakeups(agentId)).toHaveLength(1);

    // 5. From here, every check passes in one tick each: `pr_ci` (CI green),
    // `pr_merge` (merges with a merge commit pinned to the verified head),
    // `workflow_on_sha` (the release run was cancelled by concurrency, but
    // the decider follows it to the run that superseded it), `npm_version`
    // (the dist-tag's release tag contains the merge commit). No wake at any
    // step; the plan closes the task `done` with a system summary comment,
    // not a wake, once the last check passes.
    let tick = secondPoll;
    for (let i = 0; i < 4; i += 1) {
      tick = new Date(tick.getTime() + 6 * 60 * 1000);
      await heartbeat.tickIssueMonitors(tick);
    }

    plan = await planRow(planId);
    expect(plan?.status).toBe("passed");
    expect(plan?.outputs).toMatchObject({ headSha: SHA_NEW, mergeSha: MERGE_SHA, version: NPM_VERSION, tag: `microvac-v${NPM_VERSION}` });
    expect(plan?.checks.every((c) => c.status === "passed")).toBe(true);

    const issue = await issueRow(issueId);
    expect(issue?.status).toBe("done");

    // The only wake across the whole scenario is the original CI-red one.
    const finalWakeups = await wakeups(agentId);
    expect(finalWakeups).toHaveLength(1);
    expect((finalWakeups[0]!.payload as { watchPlan?: { failedCheckType: string } }).watchPlan?.failedCheckType).toBe("pr_ci");

    // The merge and the workflow-run follow-through actually happened against the fake GitHub.
    expect(github.calls).toContain(`PUT ${REPO_PREFIX}/pulls/${PR_NUMBER}/merge`);
    expect(github.prState.merged).toBe(true);
  });
});
