import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  applyPendingMigrations,
  companies,
  createDb,
  goals,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import {
  EMBEDDED_POSTGRES_TEST_TIMEOUT_MS,
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { activeIssueInteractionCondition } from "../../services/issue-question-context.js";
import { awaitingHumanAnswer } from "../block-reasons/defaults.js";
import { HookRegistry } from "../kernel/hooks.js";
import type { PluginCardValidation } from "./validation.js";

const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_INTERACTIONS_TEST_DATABASE_URL");
const embeddedPostgresSupport = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("plugin_card interactions (ADR 0015)", () => {
  let db!: ReturnType<typeof createDb>;
  let svc!: ReturnType<typeof issueThreadInteractionService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const fibers: { dispose(): Promise<unknown> }[] = [];

  beforeAll(async () => {
    if (externalUrl) await applyPendingMigrations(externalUrl);
    else tempDb = await startEmbeddedPostgresTestDatabase("microvac-plugin-cards-");
    db = createDb(externalUrl ?? tempDb!.connectionString);
    svc = issueThreadInteractionService(db);
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
    await db.delete(issueThreadInteractions);
    await db.delete(activityLog);
    await db.delete(issues);
    await db.delete(goals);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  async function seedIssue() {
    const companyId = randomUUID();
    const goalId = randomUUID();
    const issueId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Microvac",
      issuePrefix: `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(goals).values({ id: goalId, companyId, title: "Cards", level: "task", status: "active" });
    await db.insert(issues).values({
      id: issueId, companyId, goalId, title: "Cards", status: "in_progress", priority: "medium",
    });
    return { id: issueId, companyId };
  }

  async function bootPlugin(actions: string[]) {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("interaction.pluginCard.validate", (value, context): PluginCardValidation => {
      if (context.payload.plugin !== "openui-cards") return value;
      return context.phase === "create" ? { status: "valid", actions } : { status: "valid" };
    });
  }

  function cardInput(title = "Pick a plan") {
    return {
      kind: "plugin_card" as const,
      title,
      payload: { plugin: "openui-cards", type: "openui", body: "root = Card([])" },
    };
  }

  async function activeIds(issueId: string) {
    const rows = await db.select({ id: issueThreadInteractions.id }).from(issueThreadInteractions)
      .where(and(eq(issueThreadInteractions.issueId, issueId), eq(issueThreadInteractions.status, "pending"),
        activeIssueInteractionCondition()));
    return rows.map((row) => row.id);
  }

  it("refuses a card when its plugin is not active", async () => {
    const issue = await seedIssue();
    await expect(svc.create(issue, cardInput(), { userId: "local-board" })).rejects.toMatchObject({
      status: 422,
      details: { code: "plugin_card_plugin_inactive", plugin: "openui-cards" },
    });
  });

  it("creates a decision card that waits on the human and answers it through the plugin", async () => {
    const issue = await seedIssue();
    await bootPlugin(["a", "b"]);
    const created = await svc.create(issue, cardInput(), { userId: "local-board" });
    expect(created).toMatchObject({
      kind: "plugin_card", status: "pending", continuationPolicy: "wake_assignee",
      payload: { plugin: "openui-cards", actions: ["a", "b"] },
    });
    expect(await activeIds(issue.id)).toEqual([created.id]);
    const blocked = await awaitingHumanAnswer.detect([{ id: issue.id } as never], { db, companyId: issue.companyId } as never);
    expect(blocked.get(issue.id)).toEqual({ text: "Pick a plan", interactionId: created.id });

    await expect(svc.answerPluginCard(issue, created.id, { pluginCard: { actionId: "z", values: {} } },
      { userId: "local-board" })).rejects.toMatchObject({ status: 422 });
    const answered = await svc.answerPluginCard(issue, created.id,
      { pluginCard: { actionId: "b", values: { budget: 300 } } }, { userId: "local-board" });
    expect(answered).toMatchObject({
      status: "answered",
      result: { version: 1, actionId: "b", values: { budget: 300 }, note: null, summaryMarkdown: "b · budget = 300" },
    });
    await expect(svc.answerPluginCard(issue, created.id, { pluginCard: { actionId: "b", values: {} } },
      { userId: "local-board" })).rejects.toMatchObject({ status: 409 });
  });

  it("keeps a presentation card out of the agent's way and acknowledges it with Seen", async () => {
    const issue = await seedIssue();
    await bootPlugin([]);
    const created = await svc.create(issue, cardInput("Weekly figures"), { userId: "local-board" });
    expect(created).toMatchObject({ status: "pending", continuationPolicy: "none", payload: { actions: [] } });
    expect(await activeIds(issue.id)).toEqual([]);
    const blocked = await awaitingHumanAnswer.detect([{ id: issue.id } as never], { db, companyId: issue.companyId } as never);
    expect(blocked.has(issue.id)).toBe(false);

    for (const fiber of fibers.splice(0)) await fiber.dispose();
    const seen = await svc.answerPluginCard(issue, created.id, { pluginCard: { actionId: null, values: {} } },
      { userId: "local-board" });
    expect(seen).toMatchObject({ status: "answered", continuationPolicy: "none", result: { summaryMarkdown: "Seen" } });
  });

  it("does not take question answers for a plugin card", async () => {
    const issue = await seedIssue();
    await bootPlugin(["a"]);
    const created = await svc.create(issue, cardInput(), { userId: "local-board" });
    await expect(svc.answerQuestions(issue, created.id, { answers: [] }, { userId: "local-board" }))
      .rejects.toMatchObject({ status: 422 });
  });
});
