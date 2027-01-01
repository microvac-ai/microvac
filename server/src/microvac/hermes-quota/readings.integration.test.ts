import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { agents, budgetPolicies, companies, createDb, heartbeatRuns, hermesQuotaReadings, type Db } from "@paperclipai/db";
import { createQuotaBudgetWait } from "../../services/heartbeat/quota-budget-admission.js";
import { startEmbeddedPostgresTestDatabase } from "@paperclipai/db/test-embedded-postgres";
import { pollHermesQuotaReadings, reconcileHermesFleetProfiles } from "./readings.js";

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: Db;

beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("hermes-quota-integration-");
  db = createDb(database.connectionString);
}, 90_000);

afterAll(async () => {
  await database?.cleanup();
});

it("reports a failed quota command at admission without exposing its output", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hermes-quota-failure-"));
  try {
    const home = path.join(root, "profile");
    const command = path.join(root, "hermes");
    await writeFile(command, "#!/bin/sh\necho sensitive-output >&2\nexit 2\n", { mode: 0o700 });
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Quota failure integration", issuePrefix: companyId.slice(0, 4).toUpperCase() });
    const [agent] = await db.insert(agents).values({ companyId, name: "Test agent", status: "idle", adapterType: "hermes_local", adapterConfig: { env: { HERMES_HOME: home }, hermesCommand: command } }).returning();
    await db.insert(budgetPolicies).values({ companyId, scopeType: "agent", scopeId: agent!.id, metric: "quota_percent", windowKind: "quota_5h", amount: 80 });
    await pollHermesQuotaReadings(db);
    const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId: agent!.id, status: "running", invocationSource: "automation", triggerDetail: "system" }).returning();
    const deps = {
      setRunStatusIfRunning: vi.fn(async (_id: string, _status: "cancelled", _patch: unknown) => ({ updated: true, run: undefined })),
      setWakeupStatus: vi.fn(async () => undefined),
      appendRunEvent: vi.fn(async () => undefined),
      scheduleBoundedRetryForRun: vi.fn(async () => ({ outcome: "scheduled" as const })),
      releaseIssueExecutionAndPromote: vi.fn(async () => undefined),
      finalizeAgentStatus: vi.fn(async () => undefined),
    };
    expect(await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run!, agent!, { resumingAdmittedRun: false, conversation: false })).toBe(true);
    const patch = deps.setRunStatusIfRunning.mock.calls[0]?.[2] as unknown as { error: string };
    expect(patch.error).toContain("command failed");
    expect(patch.error).not.toContain("sensitive-output");
    await db.update(agents).set({ status: "terminated" }).where(eq(agents.id, agent!.id));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);

it("reports an account-level quota failure without exposing provider output", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hermes-quota-account-failure-"));
  try {
    const home = path.join(root, "profile");
    const command = path.join(root, "hermes");
    const snapshot = JSON.stringify({ version: 1, fetchedAt: new Date().toISOString(), accounts: [{ provider: "anthropic", identity: "test-account", error: "sensitive-output", windows: [] }] });
    await writeFile(command, `#!/bin/sh\nprintf '%s\\n' '${snapshot}'\n`, { mode: 0o700 });
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Quota account failure", issuePrefix: companyId.slice(0, 4).toUpperCase() });
    const [agent] = await db.insert(agents).values({ companyId, name: "Test agent", status: "idle", adapterType: "hermes_local", adapterConfig: { env: { HERMES_HOME: home }, hermesCommand: command } }).returning();
    await db.insert(budgetPolicies).values({ companyId, scopeType: "agent", scopeId: agent!.id, metric: "quota_percent", windowKind: "quota_5h", amount: 80 });
    await pollHermesQuotaReadings(db);
    const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId: agent!.id, status: "running", invocationSource: "automation", triggerDetail: "system" }).returning();
    const deps = {
      setRunStatusIfRunning: vi.fn(async (_id: string, _status: "cancelled", _patch: unknown) => ({ updated: true, run: undefined })),
      setWakeupStatus: vi.fn(async () => undefined),
      appendRunEvent: vi.fn(async () => undefined),
      scheduleBoundedRetryForRun: vi.fn(async () => ({ outcome: "scheduled" as const })),
      releaseIssueExecutionAndPromote: vi.fn(async () => undefined),
      finalizeAgentStatus: vi.fn(async () => undefined),
    };
    expect(await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run!, agent!, { resumingAdmittedRun: false, conversation: false })).toBe(true);
    const patch = deps.setRunStatusIfRunning.mock.calls[0]?.[2] as unknown as { error: string };
    expect(patch.error).toContain("account quota request failed");
    expect(patch.error).not.toContain("sensitive-output");
    await db.update(agents).set({ status: "terminated" }).where(eq(agents.id, agent!.id));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);

it("repairs an idle profile at startup and again before a real adapter quota command", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hermes-quota-binding-"));
  try {
    const home = path.join(root, "profile");
    const plugin = path.join(home, "plugins", "microvac-guard");
    const old = path.join(root, "old", "microvac-guard");
    const command = path.join(root, "hermes");
    const snapshot = JSON.stringify({ version: 1, fetchedAt: new Date().toISOString(), accounts: [{ provider: "anthropic", identity: "test-account", windows: [{ key: "5h", label: "5h", windowSec: 18000, usedPercent: 42, resetsAt: null }] }] });
    await writeFile(command, `#!/bin/sh\n[ -d "$HERMES_HOME/plugins/microvac-guard" ] || exit 2\nprintf '%s\\n' '${snapshot}'\n`, { mode: 0o700 });
    await mkdir(old, { recursive: true });
    await mkdir(path.dirname(plugin), { recursive: true });
    await symlink(old, plugin);
    await rm(path.join(root, "old"), { recursive: true });

    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Quota integration", issuePrefix: companyId.slice(0, 4).toUpperCase() });
    const [agent] = await db.insert(agents).values({ companyId, name: "Test agent", status: "idle", adapterType: "hermes_local", adapterConfig: { env: { HERMES_HOME: home }, hermesCommand: command } }).returning();
    await db.insert(budgetPolicies).values({ companyId, scopeType: "agent", scopeId: agent!.id, metric: "quota_percent", windowKind: "quota_5h", amount: 80 });

    await reconcileHermesFleetProfiles(db);
    expect((await stat(plugin)).isDirectory()).toBe(true);
    await rm(plugin);
    await symlink(old, plugin);
    const result = await pollHermesQuotaReadings(db);
    expect(result).toMatchObject({ profiles: 1, read: 1, failed: 0, written: 1 });
    expect((await stat(plugin)).isDirectory()).toBe(true);
    const rows = await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.usedPercent).toBe(42);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);

it("preserves an operator plugin directory and an opted-out broken link during reconciliation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hermes-quota-operator-"));
  try {
    const operatorHome = path.join(root, "operator");
    const optedOutHome = path.join(root, "opted-out");
    const operatorPlugin = path.join(operatorHome, "plugins", "microvac-guard");
    const optedOutPlugin = path.join(optedOutHome, "plugins", "microvac-guard");
    const oldTarget = path.join(root, "removed-plugin");
    await mkdir(operatorPlugin, { recursive: true });
    await writeFile(path.join(operatorPlugin, "operator-owned"), "preserve me");
    await mkdir(path.dirname(optedOutPlugin), { recursive: true });
    await symlink(oldTarget, optedOutPlugin);

    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Quota operator integration", issuePrefix: companyId.slice(0, 4).toUpperCase() });
    await db.insert(agents).values([
      { companyId, name: "Operator profile", status: "idle", adapterType: "hermes_local", adapterConfig: { env: { HERMES_HOME: operatorHome } } },
      { companyId, name: "Opted out profile", status: "idle", adapterType: "hermes_local", adapterConfig: { env: { HERMES_HOME: optedOutHome }, fleetSkills: false } },
    ]);

    await reconcileHermesFleetProfiles(db);
    expect(await readFile(path.join(operatorPlugin, "operator-owned"), "utf8")).toBe("preserve me");
    expect(await readlink(optedOutPlugin)).toBe(oldTarget);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);
