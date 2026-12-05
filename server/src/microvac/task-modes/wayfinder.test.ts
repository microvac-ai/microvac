import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import { agents, companies, createDb, issues } from "@paperclipai/db";
import { forgetTaskModeBasesForTests, resolveBaseMode } from "@paperclipai/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { buildPaperclipTaskMarkdown } from "../../services/heartbeat/task-markdown.js";
import { DEFAULT_ENTRIES } from "../kernel/start.js";
import { BUNDLED_PLUGINS } from "../kernel/bundled-plugins.js";
import { taskModeChildAssignee, taskModePlanExempt, taskModeReviewsPlan } from "./hooks.js";
import { TaskModeRegistry } from "./registry.js";

// Plain JavaScript without declarations, loaded like the kernel loader does.
const WAYFINDER_PACKAGE: string = "@microvac/plugin-wayfinder";
const wayfinder = await import(WAYFINDER_PACKAGE);
const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describe("Wayfinder plugin in the kernel", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];

  async function start(config: Record<string, unknown> = {}) {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(await root.plugin(wayfinder, config));
    return root;
  }

  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
  });

  it("is bundled but off by default", () => {
    expect(BUNDLED_PLUGINS).toContain("@microvac/plugin-wayfinder");
    expect(JSON.stringify(DEFAULT_ENTRIES)).not.toContain("wayfinder");
  });

  it("lists its modes for every company", async () => {
    const root = await start();
    const ids = (await root.taskModes.list("c1")).map((mode) => mode.id);
    expect(ids).toEqual(["standard", "planning", "ask", "wayfinder.map", "wayfinder.grilling", "wayfinder.research", "wayfinder.delivery"]);
    const tabs = (await root.taskModes.list("c1")).filter((mode) => mode.tab).map((mode) => [mode.id, mode.tab?.label]);
    expect(tabs).toEqual([["wayfinder.map", "Map"]]);
  });

  it("runs a Grilling task as an Ask task whose plan goes through the core plan card", async () => {
    await start();
    expect(resolveBaseMode("wayfinder.grilling")).toBe("ask");
    expect(taskModeReviewsPlan("wayfinder.grilling")).toBe(true);
    expect(taskModePlanExempt("wayfinder.grilling")).toBe(true);
    expect(buildPaperclipTaskMarkdown({ issue: { id: "t", identifier: "T-1", title: "Scope", workMode: "wayfinder.grilling" } }))
      .toContain("Grilling mode directive:");
  });

  it("leaves its tasks working as their base mode once disabled", async () => {
    await start();
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    expect(resolveBaseMode("wayfinder.grilling")).toBe("ask");
    expect(taskModeReviewsPlan("wayfinder.grilling")).toBe(false);
    expect(buildPaperclipTaskMarkdown({ issue: { id: "t", identifier: "T-1", title: "Scope", workMode: "wayfinder.grilling" } }))
      .toContain("Ask mode directive:");
  });

  describeEmbeddedPostgres("child assignment", () => {
    let db!: ReturnType<typeof createDb>;
    let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

    beforeAll(async () => {
      tempDb = await startEmbeddedPostgresTestDatabase("microvac-wayfinder-children-");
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

    async function seed() {
      const companyId = randomUUID();
      await db.insert(companies).values({ id: companyId, name: "Acme", issuePrefix: `W${companyId.slice(0, 5).toUpperCase()}` });
      const [mapper] = await db.insert(agents).values({ companyId, name: "Mapper", role: "engineer", adapterType: "process" }).returning({ id: agents.id });
      const [map] = await db.insert(issues).values({ companyId, title: "Launch", workMode: "wayfinder.map", assigneeAgentId: mapper!.id }).returning({ id: issues.id });
      const [plain] = await db.insert(issues).values({ companyId, title: "Plain", assigneeAgentId: mapper!.id }).returning({ id: issues.id });
      return { companyId, mapperId: mapper!.id, mapId: map!.id, plainId: plain!.id };
    }

    it("gives a child without assignee to the Wayfinder task's agent by default", async () => {
      await start();
      const { companyId, mapperId, mapId, plainId } = await seed();
      expect(await taskModeChildAssignee(db, companyId, { parentId: mapId, workMode: "wayfinder.grilling" })).toBe(mapperId);
      expect(await taskModeChildAssignee(db, companyId, { parentId: mapId, workMode: "planning", assigneeAgentId: "explicit" })).toBeUndefined();
      expect(await taskModeChildAssignee(db, companyId, { parentId: plainId, workMode: "wayfinder.grilling" })).toBeUndefined();
      expect(await taskModeChildAssignee(db, randomUUID(), { parentId: mapId, workMode: "planning" })).toBeUndefined();
    });

    it("leaves children unassigned for task routing with `none`", async () => {
      const { companyId, mapId } = await seed();
      await start({ companies: { [companyId]: { childAssignment: "none", agents: {} } } });
      expect(await taskModeChildAssignee(db, companyId, { parentId: mapId, workMode: "wayfinder.delivery" })).toBeUndefined();
    });

    it("does not read the parent while the plugin is off", async () => {
      const root = new Context();
      fibers.push(await root.plugin(TaskModeRegistry));
      const { companyId, mapId } = await seed();
      expect(await taskModeChildAssignee(db, companyId, { parentId: mapId, workMode: "planning" })).toBeUndefined();
    });
  });
});
