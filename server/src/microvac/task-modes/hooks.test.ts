import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import { agents, companies, createDb, issues } from "@paperclipai/db";
import { forgetTaskModeBasesForTests } from "@paperclipai/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { buildPaperclipTaskMarkdown } from "../../services/heartbeat/task-markdown.js";
import { classifyRunLiveness } from "../../services/run-liveness.js";
import { notifyTaskModeRunEnd, taskModePlanExempt, taskModePromptSection, taskModeReviewsPlan, type TaskModeRunEnd } from "./hooks.js";
import { TaskModeRegistry } from "./registry.js";

const issue = { id: "task-1", identifier: "TEST-1", title: "Shape the launch" };
const planOnlyRun = {
  runStatus: "succeeded",
  issue: { status: "in_progress", title: "Shape the launch", description: "Settle the scope." },
  resultJson: { summary: "Plan:\n- Ask the open questions\n- Write the plan" },
  stdoutExcerpt: null, stderrExcerpt: null, error: null, errorCode: null, continuationAttempt: 0, evidence: null,
} as const;

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describe("task mode hooks", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  const runEnd = vi.fn<(run: TaskModeRunEnd) => void>();

  async function start() {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(await root.plugin({
      name: "test/wayfinder",
      inject: ["taskModes"],
      apply(ctx: Context) {
        ctx.taskModes.register({
          id: "wayfinder.grilling", label: "Grilling", baseMode: "ask",
          hooks: {
            promptSection: (task) => ["Grilling mode directive:", `Grill ${task.title} with question cards.`],
            runLiveness: () => ({ planExempt: true }),
            planReview: () => true,
            runEnd,
          },
        });
        ctx.taskModes.register({ id: "wayfinder.research", label: "Research", baseMode: "standard" });
      },
    }));
  }

  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
    runEnd.mockReset();
  });

  it("uses the mode's directive in place of its base mode's", async () => {
    await start();
    const markdown = buildPaperclipTaskMarkdown({ issue: { ...issue, workMode: "wayfinder.grilling" } });
    expect(markdown).toContain("Grilling mode directive:");
    expect(markdown).toContain("Grill Shape the launch with question cards.");
    expect(markdown).not.toContain("Ask mode directive:");
  });

  it("falls back to the base mode for every unfilled hook", async () => {
    await start();
    expect(taskModePromptSection({ ...issue, workMode: "wayfinder.research" })).toBeNull();
    expect(buildPaperclipTaskMarkdown({ issue: { ...issue, workMode: "wayfinder.research" } })).not.toContain("directive:");
    expect(taskModePlanExempt("wayfinder.research")).toBe(false);
    expect(taskModeReviewsPlan("wayfinder.research")).toBe(false);
    expect(taskModePlanExempt("planning")).toBe(true);
    expect(taskModeReviewsPlan("planning")).toBe(true);
    expect(taskModeReviewsPlan("ask")).toBe(false);
  });

  it("lets a mode take the planning exemption of run liveness and the core plan card", async () => {
    await start();
    expect(classifyRunLiveness({ ...planOnlyRun, issue: { ...planOnlyRun.issue, workMode: "wayfinder.grilling" } }).livenessState).toBe("advanced");
    expect(classifyRunLiveness({ ...planOnlyRun, issue: { ...planOnlyRun.issue, workMode: "wayfinder.research" } }).livenessState).toBe("plan_only");
    expect(taskModeReviewsPlan("wayfinder.grilling")).toBe(true);
  });

  it("behaves as the base mode once the plugin stops", async () => {
    await start();
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    const markdown = buildPaperclipTaskMarkdown({ issue: { ...issue, workMode: "wayfinder.grilling" } });
    expect(markdown).toContain("Ask mode directive:");
    expect(taskModePlanExempt("wayfinder.grilling")).toBe(false);
    expect(taskModeReviewsPlan("wayfinder.grilling")).toBe(false);
  });

  it("keeps the base directive when a hook throws", async () => {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(await root.plugin({
      name: "test/broken",
      inject: ["taskModes"],
      apply(ctx: Context) {
        ctx.taskModes.register({ id: "broken.mode", label: "Broken", baseMode: "ask", hooks: { promptSection: () => { throw new Error("boom"); } } });
      },
    }));
    expect(buildPaperclipTaskMarkdown({ issue: { ...issue, workMode: "broken.mode" } })).toContain("Ask mode directive:");
  });

  describeEmbeddedPostgres("run end", () => {
    let db!: ReturnType<typeof createDb>;
    let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

    beforeAll(async () => {
      tempDb = await startEmbeddedPostgresTestDatabase("microvac-task-mode-hooks-");
      db = createDb(tempDb.connectionString);
    }, 30_000);

    afterAll(async () => {
      await tempDb?.cleanup();
    });

    afterEach(async () => {
      await db.delete(issues);
      await db.delete(agents);
      await db.delete(companies);
    });

    it("hands a settled run to its task's mode, and nothing else", async () => {
      await start();
      const companyId = randomUUID();
      await db.insert(companies).values({ id: companyId, name: "Acme", issuePrefix: `H${companyId.slice(0, 5).toUpperCase()}` });
      const [grilling] = await db.insert(issues).values({ companyId, title: "Grill", workMode: "wayfinder.grilling" }).returning({ id: issues.id });
      const [research] = await db.insert(issues).values({ companyId, title: "Look", workMode: "wayfinder.research" }).returning({ id: issues.id });
      const run = { companyId, runId: "run-1", agentId: "agent-1" };
      await notifyTaskModeRunEnd(db, { ...run, issueId: grilling!.id, status: "succeeded" });
      await notifyTaskModeRunEnd(db, { ...run, issueId: grilling!.id, status: "running" });
      await notifyTaskModeRunEnd(db, { ...run, issueId: research!.id, status: "failed" });
      await notifyTaskModeRunEnd(db, { ...run, companyId: randomUUID(), issueId: grilling!.id, status: "succeeded" });
      expect(runEnd).toHaveBeenCalledTimes(1);
      expect(runEnd).toHaveBeenCalledWith({ ...run, issueId: grilling!.id, workMode: "wayfinder.grilling", status: "succeeded" });
    });
  });
});
