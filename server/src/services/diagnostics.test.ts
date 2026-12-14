import { agents, companies, createDb, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS, heartbeatRuns, issues } from "@paperclipai/db";
import type { Db } from "@paperclipai/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveExternalTestDatabaseUrl } from "../__tests__/helpers/external-test-database.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { diagnosticsService } from "./diagnostics.js";

// MON-1727: diagnosticsService.agentsAtDailyCapWithPendingWork is a thin
// wire-shaping wrapper around listAgentsAtDailyCapWithPendingWork (MON-1670),
// which is already exhaustively covered in timer-policy.test.ts. These tests
// only check that the diagnostics endpoint's wrapping stays correct.
const external = resolveExternalTestDatabaseUrl("PAPERCLIP_DIAGNOSTICS_TEST_DATABASE_URL");
const support = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
if (!support.supported) console.warn(`Skipping diagnostics service database tests: ${support.reason}`);

describe.skipIf(!support.supported)("diagnosticsService.agentsAtDailyCapWithPendingWork", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | undefined;
  let db: Db;

  beforeAll(async () => {
    if (!external) database = await startEmbeddedPostgresTestDatabase("paperclip-diagnostics-daily-cap");
    db = createDb(external ?? database!.connectionString, { maxConnections: 4 });
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table companies restart identity cascade`);
  });

  it("returns an empty diagnostics payload when no agent is at its daily cap", async () => {
    const [company] = await db.insert(companies).values({ name: "Diagnostics", issuePrefix: "DG" }).returning();
    expect(await diagnosticsService(db).agentsAtDailyCapWithPendingWork(company.id)).toEqual({ count: 0, agents: [] });
  });

  it("wraps each capped agent with pending work into { count, agents }", async () => {
    const [company] = await db.insert(companies).values({ name: "Diagnostics", issuePrefix: "DG2" }).returning();
    const [agent] = await db.insert(agents).values({
      companyId: company.id, name: "Capped agent", status: "idle", adapterType: "process",
      runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, maxDailyRuns: 1 } },
    }).returning();
    await db.insert(heartbeatRuns).values({
      companyId: company.id, agentId: agent.id, status: "succeeded", startedAt: new Date(), finishedAt: new Date(),
    });
    await db.insert(issues).values({ companyId: company.id, title: "Waiting ticket", status: "todo", assigneeAgentId: agent.id });

    const result = await diagnosticsService(db).agentsAtDailyCapWithPendingWork(company.id);
    expect(result).toMatchObject({
      count: 1,
      agents: [{ agentId: agent.id, agentName: "Capped agent", reason: "heartbeat.daily_run_limit", pendingIssueCount: 1 }],
    });
  });
});
