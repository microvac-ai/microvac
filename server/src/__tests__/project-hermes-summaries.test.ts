import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  activityLog,
  agents,
  companies,
  createDb,
  heartbeatRuns,
  issues,
  projectHermesSummaries,
  projects,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { projectHermesSummaryService } from "../services/project-hermes-summaries.ts";
import { withBuiltInAgentMarker } from "../lib/built-in-agent-metadata.ts";
import { SUMMARIZER_BUILT_IN_KEY } from "../services/summary-slots.ts";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

function issuePrefix(id: string) {
  return `T${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres project-hermes-summary tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// D023 (MON-1248/MON-1253): this suite is the regression guard that the
// Hermes project summary channel (1) never routes through the native
// `summary-slots` channel the built-in `summarizer` owns, and (2) can only be
// written by the project's configured lead Hermes agent, running the exact
// generation task it was assigned — never the built-in summarizer, never a
// stale or foreign task/run.
describeEmbeddedPostgres("project hermes summary service", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-project-hermes-summaries-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(projectHermesSummaries);
    await db.delete(issues);
    await db.delete(heartbeatRuns);
    await db.delete(projects);
    await db.delete(activityLog);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Paperclip",
      issuePrefix: issuePrefix(companyId),
      defaultResponsibleUserId: "responsible-user",
    });
    return companyId;
  }

  async function seedProject(companyId: string, leadAgentId: string | null = null) {
    const projectId = randomUUID();
    await db.insert(projects).values({ id: projectId, companyId, name: "Paperclip App", leadAgentId });
    return projectId;
  }

  async function seedAgent(companyId: string, opts: { builtIn?: boolean } = {}) {
    const agentId = randomUUID();
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: opts.builtIn ? "Summarizer" : "Hermes lead",
      role: "general",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: { model: "gpt-5.4" },
      metadata: opts.builtIn
        ? withBuiltInAgentMarker(null, { key: SUMMARIZER_BUILT_IN_KEY, featureKeys: [SUMMARIZER_BUILT_IN_KEY] })
        : null,
    });
    return agentId;
  }

  async function seedRun(companyId: string, agentId: string) {
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running" });
    return runId;
  }

  function project(companyId: string, projectId: string, leadAgentId: string | null) {
    return { id: projectId, companyId, leadAgentId };
  }

  describe("generate", () => {
    it("fails when the project has no lead agent configured", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId, null);
      const svc = projectHermesSummaryService(db);

      await expect(
        svc.generate(project(companyId, projectId, null), { userId: "board-user" }),
      ).rejects.toMatchObject({ status: 422, details: { code: "lead_agent_not_configured" } });
    });

    it("creates a generation task assigned to the lead agent, never the native summarizer channel", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const result = await svc.generate(project(companyId, projectId, leadAgentId), { userId: "board-user" });

      expect(result.alreadyGenerating).toBe(false);
      expect(result.summary.status).toBe("generating");
      expect(result.generatingIssue.assigneeAgentId).toBe(leadAgentId);
      expect(result.generatingIssue.id).toBeTruthy();
    });

    it("does not start a second generation while one is already running", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const first = await svc.generate(project(companyId, projectId, leadAgentId), { userId: "board-user" });
      const second = await svc.generate(project(companyId, projectId, leadAgentId), { userId: "board-user" });

      expect(second.alreadyGenerating).toBe(true);
      expect(second.generatingIssue.id).toBe(first.generatingIssue.id);
    });
  });

  describe("write (D023 regression gate)", () => {
    async function startGeneration(companyId: string, projectId: string, leadAgentId: string) {
      const svc = projectHermesSummaryService(db);
      return svc.generate(project(companyId, projectId, leadAgentId), { userId: "board-user" });
    }

    async function checkOutGenerationTask(generationIssueId: string, companyId: string, agentId: string) {
      const runId = await seedRun(companyId, agentId);
      // Simulate the harness checking out the generation task for this run
      // (see MON-1253 wake payload: "harness already checked out this issue").
      await db.update(issues).set({ checkoutRunId: runId }).where(eq(issues.id, generationIssueId));
      return runId;
    }

    it("accepts a write from the lead agent running its assigned generation task", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const generated = await startGeneration(companyId, projectId, leadAgentId);
      const runId = await checkOutGenerationTask(generated.generatingIssue.id, companyId, leadAgentId);
      const result = await svc.write(
        project(companyId, projectId, leadAgentId),
        { content: "Project is on track.", generatingIssueId: generated.generatingIssue.id },
        { agentId: leadAgentId, runId },
      );

      expect(result.status).toBe("ready");
      expect(result.content).toBe("Project is on track.");
      expect(result.lastGeneratedByAgentId).toBe(leadAgentId);
    });

    it("rejects a write from the native built-in summarizer agent (D023 regression)", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const summarizerAgentId = await seedAgent(companyId, { builtIn: true });
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const generated = await startGeneration(companyId, projectId, leadAgentId);
      // Even if the built-in summarizer somehow got checked out on the task
      // (it is never assigned it in practice — generate() always assigns
      // leadAgentId), the writer assertion must still reject it outright.
      const runId = await checkOutGenerationTask(generated.generatingIssue.id, companyId, summarizerAgentId);

      await expect(
        svc.write(
          project(companyId, projectId, leadAgentId),
          { content: "Hijacked", generatingIssueId: generated.generatingIssue.id },
          { agentId: summarizerAgentId, runId },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects a write from an agent that is not the project's lead agent", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const otherAgentId = await seedAgent(companyId);
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const generated = await startGeneration(companyId, projectId, leadAgentId);
      const runId = await checkOutGenerationTask(generated.generatingIssue.id, companyId, otherAgentId);

      await expect(
        svc.write(
          project(companyId, projectId, leadAgentId),
          { content: "Not mine to write", generatingIssueId: generated.generatingIssue.id },
          { agentId: otherAgentId, runId },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects a write from a different run than the one checked out on the generation task", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const generated = await startGeneration(companyId, projectId, leadAgentId);
      await checkOutGenerationTask(generated.generatingIssue.id, companyId, leadAgentId);
      // A run id that was never attached to the generation task's checkout
      // (the agent itself is correct, only the run differs).
      const foreignRunId = randomUUID();

      await expect(
        svc.write(
          project(companyId, projectId, leadAgentId),
          { content: "Wrong run", generatingIssueId: generated.generatingIssue.id },
          { agentId: leadAgentId, runId: foreignRunId },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects a write that does not reference the active generation task", async () => {
      const companyId = await seedCompany();
      const leadAgentId = await seedAgent(companyId);
      const projectId = await seedProject(companyId, leadAgentId);
      const svc = projectHermesSummaryService(db);

      const generated = await startGeneration(companyId, projectId, leadAgentId);
      const runId = await checkOutGenerationTask(generated.generatingIssue.id, companyId, leadAgentId);

      await expect(
        svc.write(
          project(companyId, projectId, leadAgentId),
          { content: "Stale task", generatingIssueId: randomUUID() },
          { agentId: leadAgentId, runId },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });
  });
});
