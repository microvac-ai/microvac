import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, authUsers, companies, companyMemberships, createDb, heartbeatRuns, issues, projects } from "@paperclipai/db";
import {
  findServerAdapter,
  registerServerAdapter,
  unregisterServerAdapter,
  type AdapterExecutionContext,
} from "../adapters/index.js";
import { heartbeatService } from "../services/heartbeat.js";
import { issueService } from "../services/issues.js";
import { recoveryPostgresSupport, startRecoveryPostgres } from "./helpers/recovery-postgres.js";
import { provideHermesAdapters } from "./helpers/hermes-adapters.js";

provideHermesAdapters();

/**
 * Run settings chosen on an issue reach the Hermes adapter for that issue's
 * run, are recorded on the run, and never touch the agent's config.
 */
const support = recoveryPostgresSupport;
const describePostgres = support.supported ? describe : describe.skip;
if (!support.supported) console.warn(`Skipping run settings tests: ${support.reason}`);

describePostgres("issue run settings through a hermes_local run", () => {
  let temporary: Awaited<ReturnType<typeof startRecoveryPostgres>>;
  let db: ReturnType<typeof createDb>;
  let heartbeat: ReturnType<typeof heartbeatService>;
  const captured = new Map<string, AdapterExecutionContext>();
  const oldHome = process.env.PAPERCLIP_HOME;
  let home: string;

  beforeAll(async () => {
    temporary = await startRecoveryPostgres("microvac-run-settings-");
    db = createDb(temporary.connectionString);
    home = await mkdtemp(path.join(tmpdir(), "microvac-run-settings-"));
    process.env.PAPERCLIP_HOME = home;
    heartbeat = heartbeatService(db);
    const hermes = findServerAdapter("hermes_local");
    expect(hermes?.runSettings).toBeDefined();
    // The real Hermes module (run settings catalog included); only the CLI call is replaced.
    registerServerAdapter({
      ...hermes!,
      supportsLocalAgentJwt: false,
      execute: async (input) => {
        captured.set(input.runId, input);
        await db.update(issues).set({ status: "in_review" }).where(eq(issues.id, String(input.context.issueId)));
        return { exitCode: 0, signal: null, timedOut: false, resultJson: {} };
      },
    });
  }, 60_000);

  afterAll(async () => {
    await heartbeat?.drainActiveRunExecutions();
    unregisterServerAdapter("hermes_local");
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
    if (oldHome === undefined) delete process.env.PAPERCLIP_HOME;
    else process.env.PAPERCLIP_HOME = oldHome;
    if (home) await rm(home, { recursive: true, force: true });
  });

  async function runIssue(overrides: Record<string, unknown>) {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), projectId = randomUUID();
    const agentConfig = { model: "anthropic/claude-sonnet-4", provider: "anthropic", timeoutSec: 60 };
    const userId = `run-settings-user-${companyId}`;
    await db.insert(authUsers).values({ id: userId, name: "Run settings user", email: `${userId}@example.test`,
      createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companies).values({ id: companyId, name: "Run settings", issuePrefix: `R${companyId.slice(0, 6)}` });
    await db.insert(companyMemberships).values({ companyId, principalId: userId, principalType: "user", status: "active", membershipRole: "member" });
    await db.insert(projects).values({ id: projectId, companyId, name: "Run settings project" });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Hermes", adapterType: "hermes_local", status: "idle", adapterConfig: agentConfig,
    });
    await db.insert(issues).values({
      id: issueId, companyId, projectId, title: "Run settings fixture", status: "todo", assigneeAgentId: agentId,
      responsibleUserId: userId, issueNumber: 1, assigneeAdapterOverrides: { adapterConfig: overrides },
    });
    const run = await heartbeat.wakeup(agentId, {
      source: "on_demand", triggerDetail: "manual", reason: "manual", payload: { issueId }, contextSnapshot: { issueId },
    });
    expect(run).not.toBeNull();
    await heartbeat.drainActiveRunExecutions();
    const [finished] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, run!.id));
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    return { input: captured.get(run!.id), finished, agent, agentConfig, companyId, issueId };
  }

  it("passes the issue's model and effort to execute, records them, and leaves the agent config alone", async () => {
    const { input, finished, agent, agentConfig } = await runIssue({ model: "openai/gpt-6", reasoningEffort: "xhigh" });
    expect(input, `run ${finished?.status}: ${finished?.error}`).toBeDefined();
    expect(input!.config).toMatchObject({ model: "openai/gpt-6", reasoningEffort: "xhigh", timeoutSec: 60 });
    // Hermes resolves the provider of a model the agent was not configured for.
    expect(input!.config).not.toHaveProperty("provider");
    expect(finished!.contextSnapshot).toMatchObject({
      paperclipRunSettings: { model: "openai/gpt-6", effort: "xhigh", effortKey: "reasoningEffort" },
    });
    expect(agent!.adapterConfig).toEqual(agentConfig);
  });

  it("keeps the agent's provider when the issue only sets the effort", async () => {
    const { input, agent, agentConfig } = await runIssue({ reasoningEffort: "low" });
    expect(input!.config).toMatchObject({ model: "anthropic/claude-sonnet-4", provider: "anthropic", reasoningEffort: "low" });
    expect(agent!.adapterConfig).toEqual(agentConfig);
  });

  describe("reassignment", () => {
    async function addAgent(companyId: string, adapterType: string) {
      const id = randomUUID();
      await db.insert(agents).values({ id, companyId, name: `${adapterType} agent`, adapterType, status: "paused", adapterConfig: {} });
      return id;
    }

    async function overridesOf(issueId: string) {
      const [row] = await db.select({ overrides: issues.assigneeAdapterOverrides }).from(issues).where(eq(issues.id, issueId));
      return row!.overrides;
    }

    it("drops the run settings when the new assignee runs another adapter", async () => {
      const { companyId, issueId } = await runIssue({ model: "openai/gpt-6", reasoningEffort: "high" });
      await issueService(db).update(issueId, { assigneeAgentId: await addAgent(companyId, "claude_local") });
      expect(await overridesOf(issueId)).toBeNull();
    });

    it("keeps them for another agent on the same adapter, and takes new ones from the request", async () => {
      const { companyId, issueId } = await runIssue({ model: "openai/gpt-6", reasoningEffort: "high" });
      await issueService(db).update(issueId, { assigneeAgentId: await addAgent(companyId, "hermes_local") });
      expect(await overridesOf(issueId)).toEqual({ adapterConfig: { model: "openai/gpt-6", reasoningEffort: "high" } });
      await issueService(db).update(issueId, {
        assigneeAgentId: await addAgent(companyId, "claude_local"),
        assigneeAdapterOverrides: { adapterConfig: { effort: "max" } },
      });
      expect(await overridesOf(issueId)).toEqual({ adapterConfig: { effort: "max" } });
    });
  });
});
