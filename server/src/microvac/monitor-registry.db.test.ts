// Monitor kind registry (ADR 0037, MON-1767): a trusted, in-process plugin can
// register its own monitor kind the same way the four built-in kinds do. This
// test plays that plugin: it registers a kind nothing in core knows about,
// arms it on a task, and proves the heartbeat tick dispatches it through the
// registry and wakes the task — without touching the four built-in kinds.

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { agentWakeupRequests, agents, companies, createDb, issues } from "@paperclipai/db";
import { __unregisterMonitorKindForTests as unregisterSharedKind } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { heartbeatService } from "../services/heartbeat.js";
import {
  __unregisterMonitorKindForTests,
  getMonitorKindDefinition,
  registerMonitorKind,
  type MonitorKindDefinition,
} from "./monitor-registry.js";

const TEST_PLUGIN_KIND = "test_plugin_probe";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("monitor kind registry dispatch", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-monitor-registry-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(() => {
    __unregisterMonitorKindForTests(TEST_PLUGIN_KIND);
    unregisterSharedKind(TEST_PLUGIN_KIND);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seed() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const nextCheckAt = new Date("2026-12-05T12:00:00.000Z");
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const monitor = {
      nextCheckAt: nextCheckAt.toISOString(),
      notes: "Fake plugin check",
      scheduledBy: "assignee",
      kind: TEST_PLUGIN_KIND,
      serviceName: "Test plugin probe",
      externalRef: "https://example.test/status",
      maxAttempts: 6,
    };
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Plugin Bot", role: "engineer", status: "active", adapterType: "process",
      adapterConfig: { command: process.execPath, args: ["-e", ""], cwd: process.cwd() },
      runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true } }, permissions: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Check the fake plugin's probe", status: "in_review", priority: "medium",
      assigneeAgentId: agentId, issueNumber: 1, identifier: `${prefix}-1`,
      executionPolicy: { mode: "normal", commentRequired: true, stages: [], monitor },
      executionState: {
        status: "idle", currentStageId: null, currentStageIndex: null, currentStageType: null, currentParticipant: null,
        returnAssignee: null, completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null,
        monitor: {
          status: "scheduled", nextCheckAt: nextCheckAt.toISOString(), lastTriggeredAt: null,
          attemptCount: 0, notes: "Fake plugin check", scheduledBy: "assignee", serviceName: "Test plugin probe",
          externalRef: "https://example.test/status", timeoutAt: null, maxAttempts: 6, recoveryPolicy: null,
          clearedAt: null, clearReason: null,
        },
      },
      monitorNextCheckAt: nextCheckAt, monitorAttemptCount: 0, monitorNotes: "Fake plugin check", monitorScheduledBy: "assignee",
    });
    return { agentId, issueId, nextCheckAt };
  }

  const wakeups = (agentId: string) => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId));

  it("dispatches a plugin-registered kind through the tick and wakes the task", async () => {
    const { agentId } = await seed();
    let evaluated = 0;
    const definition: MonitorKindDefinition = {
      kind: TEST_PLUGIN_KIND,
      evaluate: async () => {
        evaluated += 1;
        return { outcome: "wake", wakeContext: { testPlugin: { status: "down", attempt: evaluated } } };
      },
      pendingSkipReason: "test_plugin_pending",
    };
    registerMonitorKind(definition);
    expect(getMonitorKindDefinition(TEST_PLUGIN_KIND)).toBe(definition);

    const result = await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));

    expect(result.triggered).toBe(1);
    expect(evaluated).toBe(1);
    const [wake] = await wakeups(agentId);
    expect(wake?.reason).toBe("issue_monitor_due");
    expect((wake?.payload as { testPlugin?: unknown }).testPlugin).toEqual({ status: "down", attempt: 1 });
  });
});
