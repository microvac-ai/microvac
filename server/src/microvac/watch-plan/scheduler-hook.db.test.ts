// Watch plan monitor (ADR 0037 / MON-1768): the scheduler hook end to end,
// using a fake "test_check" decider instead of GitHub so the two integration
// scenarios run without a network call: every check passing closes the task
// with no wake, and a failing check pauses the plan and wakes the assignee
// with a report naming the failed check and the ones already passed.

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { agentWakeupRequests, agents, companies, createDb, issues, microvacWatchPlans } from "@paperclipai/db";
import { __unregisterMonitorKindForTests as unregisterSharedKind, WATCH_PLAN_MONITOR_KIND } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { heartbeatService } from "../../services/heartbeat.js";
import { __unregisterMonitorKindForTests, registerMonitorKind, type MonitorKindDefinition } from "../monitor-registry.js";
import { createWatchPlanMonitorHook } from "./scheduler-hook.js";
import type { WatchPlanCheckDecider } from "./check-deciders.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("watch plan monitor dispatch", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(() => {
    __unregisterMonitorKindForTests(WATCH_PLAN_MONITOR_KIND);
    unregisterSharedKind(WATCH_PLAN_MONITOR_KIND);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seed(checkTypes: string[]) {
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
      id: issueId, companyId, title: "Watch plan check", status: "in_review", priority: "medium",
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
    await db.insert(microvacWatchPlans).values({
      id: planId, companyId, issueId, status: "running", currentCheckIndex: 0,
      checks: checkTypes.map((type) => ({ type, params: {}, status: "pending" as const, outputs: null, attempts: [] })),
      outputs: {},
    });
    return { companyId, agentId, issueId, planId, nextCheckAt };
  }

  function stubDecider(outcomes: WatchPlanCheckDecider): WatchPlanCheckDecider {
    return outcomes;
  }

  function registerWatchPlanKind(checkDeciders: Record<string, WatchPlanCheckDecider>) {
    const hook = createWatchPlanMonitorHook(db, { checkDeciders });
    const definition: MonitorKindDefinition = {
      kind: WATCH_PLAN_MONITOR_KIND,
      evaluate: (claimed, input) => hook.evaluate(claimed, input as Parameters<typeof hook.evaluate>[1]),
      pendingSkipReason: "watch_plan_pending",
      mergedSkipReason: "watch_plan_passed",
      // The plan id is our own internal reference, not a secret: show it as-is
      // (production registration in scheduling.ts does the same).
      redactExternalRef: (value) => value,
    };
    registerMonitorKind(definition);
  }

  const wakeups = (agentId: string) => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId));
  const planRow = (planId: string) => db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.id, planId)).then((rows) => rows[0]);
  const issueRow = (issueId: string) => db.select().from(issues).where(eq(issues.id, issueId)).then((rows) => rows[0]);

  it("closes the task with no wake once every check passes", async () => {
    const { agentId, issueId, planId } = await seed(["check_a", "check_b"]);
    let callCount = 0;
    const heartbeat = heartbeatService(db); // also runs the production registration once
    registerWatchPlanKind({
      check_a: stubDecider(async () => ({ outcome: "passed", outputs: { stepA: "ok" } })),
      check_b: stubDecider(async () => {
        callCount += 1;
        return { outcome: "passed", outputs: { stepB: "ok" } };
      }),
    });

    // Both checks pass promptly: a plan check reschedules at `now`, so one
    // more tick immediately after reaches and passes the second check too.
    const firstTick = new Date("2026-12-15T12:01:00.000Z");
    await heartbeat.tickIssueMonitors(firstTick);
    await heartbeat.tickIssueMonitors(new Date(firstTick.getTime() + 1000));

    expect(callCount).toBe(1);
    const issue = await issueRow(issueId);
    expect(issue?.status).toBe("done");
    const plan = await planRow(planId);
    expect(plan?.status).toBe("passed");
    expect(plan?.outputs).toEqual({ stepA: "ok", stepB: "ok" });
    const [wake] = await wakeups(agentId);
    expect(wake).toBeUndefined();
  });

  it("wakes the assignee with a report and pauses the plan when a check fails", async () => {
    const { agentId, issueId, planId } = await seed(["check_a", "check_b"]);
    const heartbeat = heartbeatService(db);
    registerWatchPlanKind({
      check_a: stubDecider(async () => ({ outcome: "passed", outputs: { stepA: "ok" } })),
      check_b: stubDecider(async () => ({ outcome: "failed", reason: "check_b blew up" })),
    });

    const firstTick = new Date("2026-12-15T12:01:00.000Z");
    await heartbeat.tickIssueMonitors(firstTick);
    await heartbeat.tickIssueMonitors(new Date(firstTick.getTime() + 1000));

    const issue = await issueRow(issueId);
    expect(issue?.status).toBe("in_review"); // untouched: the watch plan never closes a failed task
    const plan = await planRow(planId);
    expect(plan?.status).toBe("paused");
    expect(plan?.pausedReason).toBe("check_b blew up");
    expect(plan?.checks[0]).toMatchObject({ type: "check_a", status: "passed" });
    expect(plan?.checks[1]).toMatchObject({ type: "check_b", status: "failed" });

    const [wake] = await wakeups(agentId);
    expect(wake?.reason).toBe("issue_monitor_due");
    expect((wake?.payload as { watchPlan?: { failedCheckType: string; passedCheckTypes: string[] } }).watchPlan).toMatchObject({
      failedCheckType: "check_b", passedCheckTypes: ["check_a"], reason: "check_b blew up",
    });
  });
});
