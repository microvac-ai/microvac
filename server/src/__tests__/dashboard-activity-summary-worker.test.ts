import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { companies, createDb, summarySlots } from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { loadEnabledCompanies } from "../services/dashboard-activity-summary-worker.ts";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

function issuePrefix(id: string) {
  return `T${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres dashboard-activity-summary-worker tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("dashboard activity summary worker", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-dashboard-activity-summary-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(summarySlots);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany(overrides: {
    enabled?: boolean;
    periodHours?: number;
    status?: "active" | "paused";
  } = {}) {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Paperclip",
      issuePrefix: issuePrefix(companyId),
      defaultResponsibleUserId: "responsible-user",
      status: overrides.status ?? "active",
      dashboardActivitySummaryPrefs: {
        enabled: overrides.enabled ?? true,
        periodHours: overrides.periodHours ?? 24,
      },
    });
    return companyId;
  }

  async function seedSlot(
    companyId: string,
    lastGeneratedAt: Date | null,
    status: "idle" | "generating" | "failed" = "idle",
  ) {
    await db.insert(summarySlots).values({
      companyId,
      scopeKind: "dashboard_activity",
      scopeId: null,
      slotKey: "header",
      status,
      lastGeneratedAt,
    });
  }

  it("excludes a company whose preference is disabled", async () => {
    await seedCompany({ enabled: false });
    const due = await loadEnabledCompanies(db);
    expect(due).toHaveLength(0);
  });

  it("treats an enabled company with no prior slot as immediately due", async () => {
    const companyId = await seedCompany({ enabled: true, periodHours: 24 });
    const due = await loadEnabledCompanies(db);
    expect(due).toHaveLength(1);
    expect(due[0].companyId).toBe(companyId);
    expect(due[0].dueAt).toBeLessThanOrEqual(Date.now());
  });

  it("is not due when the configured period has not elapsed since the last generation", async () => {
    const companyId = await seedCompany({ enabled: true, periodHours: 24 });
    await seedSlot(companyId, new Date(Date.now() - 60 * 60 * 1000)); // 1h ago, period 24h
    const due = await loadEnabledCompanies(db);
    const match = due.find((row) => row.companyId === companyId);
    expect(match).toBeDefined();
    expect(match!.dueAt).toBeGreaterThan(Date.now());
  });

  it("is due once the configured period has elapsed since the last generation", async () => {
    const companyId = await seedCompany({ enabled: true, periodHours: 24 });
    await seedSlot(companyId, new Date(Date.now() - 25 * 60 * 60 * 1000)); // 25h ago, period 24h
    const due = await loadEnabledCompanies(db);
    const match = due.find((row) => row.companyId === companyId);
    expect(match).toBeDefined();
    expect(match!.dueAt).toBeLessThanOrEqual(Date.now());
  });

  it("excludes a company whose slot is already generating", async () => {
    const companyId = await seedCompany({ enabled: true, periodHours: 24 });
    await seedSlot(companyId, new Date(Date.now() - 25 * 60 * 60 * 1000), "generating");
    const due = await loadEnabledCompanies(db);
    expect(due.find((row) => row.companyId === companyId)).toBeUndefined();
  });
});
