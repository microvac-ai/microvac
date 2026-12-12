import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { activityLog, agents, companies, createDb, issueComments, issueLabels, issues, labels, projects } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { uniqueIssuePrefix } from "../../__tests__/helpers/issue-prefix.js";
import { databaseTaskRouting } from "./port.js";
import { TaskRoutingSettingsStore } from "./settings-store.js";

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("databaseTaskRouting", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let dir: string;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("microvac-task-routing-");
    db = createDb(tempDb.connectionString);
    dir = mkdtempSync(path.join(tmpdir(), "microvac-task-routing-port-"));
  }, 30_000);

  afterAll(async () => {
    await tempDb?.cleanup();
    rmSync(dir, { recursive: true, force: true });
  });

  async function seed() {
    const [company] = await db
      .insert(companies)
      .values({ name: `Routing ${randomUUID().slice(0, 6)}`, issuePrefix: uniqueIssuePrefix("TR"), defaultResponsibleUserId: "board-user" })
      .returning();
    const agentRow = async (name: string, status = "idle") =>
      (
        await db
          .insert(agents)
          .values({
            companyId: company!.id,
            name,
            role: "engineer",
            status,
            capabilities: `${name} card`,
            adapterType: "process",
            adapterConfig: { model: "base-model", reasoningEffort: "medium" },
            runtimeConfig: {},
            permissions: {},
          })
          .returning()
      )[0]!;
    const kaito = await agentRow("Kaito");
    const paused = await agentRow("Paused", "paused");
    const [project] = await db.insert(projects).values({ companyId: company!.id, name: "Site", status: "in_progress" }).returning();
    await db.insert(projects).values({ companyId: company!.id, name: "Old", status: "completed" });
    const issue = async (values: Partial<typeof issues.$inferInsert> = {}) =>
      (
        await db
          .insert(issues)
          .values({ companyId: company!.id, title: "Task", status: "todo", priority: "medium", responsibleUserId: "board-user", ...values })
          .returning()
      )[0]!;
    return { company: company!, kaito, paused, project: project!, issue };
  }

  function port() {
    const wakeup = vi.fn(async () => undefined);
    return { wakeup, port: databaseTaskRouting(db, new TaskRoutingSettingsStore(path.join(dir, `${randomUUID()}.json`)), { heartbeat: { wakeup } }) };
  }

  it("lists only the companies with routing enabled, without archived ones", async () => {
    const { company } = await seed();
    const { company: archived } = await seed();
    await db.update(companies).set({ status: "archived" }).where(eq(companies.id, archived.id));
    const store = new TaskRoutingSettingsStore(path.join(dir, `${randomUUID()}.json`));
    const routing = databaseTaskRouting(db, store, { heartbeat: { wakeup: vi.fn(async () => undefined) } });
    expect(await routing.companies()).toEqual([]);
    await store.set(company.id, { enabled: true });
    await store.set(archived.id, { enabled: true });
    await store.set(randomUUID(), { enabled: false });
    expect(await routing.companies()).toEqual([company.id]);
  });

  it("lists eligible tasks: unassigned todo, not routine runs, not labelled no-auto-route", async () => {
    const { company, kaito, issue } = await seed();
    const eligible = await issue();
    await issue({ status: "backlog" });
    await issue({ assigneeAgentId: kaito.id });
    await issue({ originKind: "routine_execution" });
    const labelled = await issue();
    const [label] = await db.insert(labels).values({ companyId: company.id, name: "no-auto-route", color: "#888888" }).returning();
    await db.insert(issueLabels).values({ companyId: company.id, issueId: labelled.id, labelId: label!.id });
    const { port: routing } = port();
    expect(await routing.eligibleTaskIds(company.id, 10)).toEqual([eligible.id]);
    expect((await routing.task(company.id, labelled.id))?.labels).toEqual(["no-auto-route"]);
  });

  it("lists assigned tasks for a model decision only when asked: no run settings, not started, no chat, never routed (MON-1664)", async () => {
    const { company, kaito, paused, issue } = await seed();
    const unassigned = await issue();
    const assigned = await issue({ assigneeAgentId: kaito.id });
    await issue({ assigneeAgentId: kaito.id, assigneeAdapterOverrides: { adapterConfig: { model: "claude-opus-5-5" } } });
    await issue({ assigneeAgentId: kaito.id, assigneeAdapterOverrides: { adapterConfig: { reasoningEffort: "high" } } });
    const otherOverrides = await issue({ assigneeAgentId: kaito.id, assigneeAdapterOverrides: { useProjectWorkspace: true } });
    await issue({ assigneeAgentId: kaito.id, startedAt: new Date() });
    await issue({ assigneeAgentId: kaito.id, status: "backlog" });
    await issue({ assigneeUserId: "board-user" });
    const pinned = await issue({ assigneeAgentId: paused.id });
    const routed = await issue({ assigneeAgentId: kaito.id });
    await db.insert(activityLog).values({
      companyId: company.id, actorType: "system", actorId: "task-routing", action: "task_routing.applied",
      entityType: "issue", entityId: routed.id, details: { runSettings: { model: "base-model", source: "agent" } },
    });
    const { port: routing } = port();
    expect(await routing.eligibleTaskIds(company.id, 20)).toEqual([unassigned.id]);
    expect(await routing.eligibleTaskIds(company.id, 20, { modelForAssigned: { excludedAgentIds: [paused.id] } })).toEqual([
      unassigned.id,
      assigned.id,
      otherOverrides.id,
    ]);
    expect(await routing.eligibleTaskIds(company.id, 20, { modelForAssigned: { excludedAgentIds: [] } })).toContain(pinned.id);
    expect(await routing.task(company.id, assigned.id)).toMatchObject({ runSettingsSetByHuman: false, conversation: false, started: false });
    expect((await routing.task(company.id, otherOverrides.id))?.runSettingsSetByHuman).toBe(false);
  });

  it("applies run settings to an assigned task without waking or reassigning, and never over run settings set meanwhile (MON-1664)", async () => {
    const { company, kaito, paused, issue } = await seed();
    const task = await issue({ assigneeAgentId: kaito.id });
    const { port: routing, wakeup } = port();
    const trace = { action: "task_routing.applied", comment: "Run settings: claude-haiku-5-5 · low", details: {} };
    // Chosen for another assignee: not applied.
    expect(await routing.apply(company.id, task.id, { adapterConfig: { model: "claude-haiku-5-5" }, runSettingsFor: paused.id }, trace)).toBe(false);
    expect(
      await routing.apply(company.id, task.id, { adapterConfig: { model: "claude-haiku-5-5", reasoningEffort: "low" }, runSettingsFor: kaito.id }, trace),
    ).toBe(true);
    const [stored] = await db.select().from(issues).where(eq(issues.id, task.id));
    expect(stored).toMatchObject({ assigneeAgentId: kaito.id, assigneeAdapterOverrides: { adapterConfig: { model: "claude-haiku-5-5", reasoningEffort: "low" } } });
    expect(wakeup).not.toHaveBeenCalled();
    expect(await routing.routedBefore(company.id, task.id)).toBe(true);

    const human = await issue({ assigneeAgentId: kaito.id, assigneeAdapterOverrides: { adapterConfig: { model: "claude-opus-5-5" } } });
    expect(await routing.apply(company.id, human.id, { adapterConfig: { model: "claude-haiku-5-5" }, runSettingsFor: kaito.id }, trace)).toBe(false);
    const [kept] = await db.select().from(issues).where(eq(issues.id, human.id));
    expect(kept?.assigneeAdapterOverrides).toEqual({ adapterConfig: { model: "claude-opus-5-5" } });
  });

  it("reads agents with their model and effort, and open projects only", async () => {
    const { company } = await seed();
    const { port: routing } = port();
    expect((await routing.agents(company.id)).map((agent) => [agent.name, agent.status, agent.model, agent.effort])).toEqual([
      ["Kaito", "idle", "base-model", "medium"],
      ["Paused", "paused", "base-model", "medium"],
    ]);
    expect((await routing.projects(company.id)).map((project) => project.name)).toEqual(["Site"]);
  });

  it("counts the agents that unassigned themselves after a routing to them as refusals", async () => {
    const { company, kaito, paused, issue } = await seed();
    const task = await issue();
    const entry = (values: Partial<typeof activityLog.$inferInsert>, at: number) =>
      db.insert(activityLog).values({
        companyId: company.id,
        actorType: "system",
        actorId: "task-routing",
        action: "task_routing.applied",
        entityType: "issue",
        entityId: task.id,
        details: {},
        createdAt: new Date(Date.UTC(2026, 11, 5, 12, 0, at)),
        ...values,
      });
    // A human unassigning Kaito before any routing is not a refusal.
    await entry({ actorType: "user", actorId: "board-user", action: "issue.updated", details: { assigneeAgentId: null, _previous: { assigneeAgentId: kaito.id } } }, 1);
    await entry({ details: { agentId: kaito.id } }, 2);
    await entry({ actorType: "agent", actorId: kaito.id, agentId: kaito.id, action: "issue.updated", details: { assigneeAgentId: null, _previous: { assigneeAgentId: kaito.id } } }, 3);
    const { port: routing } = port();
    expect(await routing.refusedAgentIds(company.id, task.id)).toEqual([kaito.id]);
    // Routed to the second agent, which releases the task: second refusal.
    await entry({ action: "task_routing.hesitated", details: { policy: "fallback-agent", agentId: paused.id } }, 4);
    await entry({ actorType: "agent", actorId: paused.id, agentId: paused.id, action: "issue.released", details: { status: "todo" } }, 5);
    expect(await routing.refusedAgentIds(company.id, task.id)).toEqual([kaito.id, paused.id]);
    // An unrelated agent edit does not count.
    await entry({ actorType: "agent", actorId: kaito.id, agentId: kaito.id, action: "issue.updated", details: { title: "x" } }, 6);
    expect(await routing.refusedAgentIds(company.id, task.id)).toEqual([kaito.id, paused.id]);
  });

  it("offers the refusal to the routed agent until it speaks on the task", async () => {
    const { company, kaito, paused, issue } = await seed();
    const task = await issue({ assigneeAgentId: kaito.id });
    const { port: routing } = port();
    expect(await routing.routedAwaitingAnswer(company.id, task.id, kaito.id)).toBe(false);
    const routedAt = new Date(Date.UTC(2026, 11, 5, 13, 0, 0));
    await db.insert(activityLog).values({
      companyId: company.id, actorType: "system", actorId: "task-routing", action: "task_routing.applied",
      entityType: "issue", entityId: task.id, details: { agentId: kaito.id }, createdAt: routedAt,
    });
    expect(await routing.routedAwaitingAnswer(company.id, task.id, kaito.id)).toBe(true);
    expect(await routing.routedAwaitingAnswer(company.id, task.id, paused.id)).toBe(false);
    await db.insert(issueComments).values({
      companyId: company.id, issueId: task.id, authorAgentId: kaito.id, body: "On it", createdAt: new Date(routedAt.getTime() + 1000),
    });
    expect(await routing.routedAwaitingAnswer(company.id, task.id, kaito.id)).toBe(false);
    // A human's pick on the decision card is never refused.
    const picked = await issue({ assigneeAgentId: kaito.id });
    await db.insert(activityLog).values({
      companyId: company.id, actorType: "system", actorId: "task-routing", action: "task_routing.applied",
      entityType: "issue", entityId: picked.id, details: { agentId: kaito.id, source: "decision-card" },
    });
    expect(await routing.routedAwaitingAnswer(company.id, picked.id, kaito.id)).toBe(false);
  });

  it("finds the nearest ancestor's project", async () => {
    const { company, project, issue } = await seed();
    const root = await issue({ projectId: project.id });
    const middle = await issue({ parentId: root.id });
    const leaf = await issue({ parentId: middle.id });
    expect(await port().port.ancestorProjectId(company.id, leaf.id)).toBe(project.id);
  });

  it("applies assignee, project and run settings in one update, comments, logs and wakes the agent", async () => {
    const { company, kaito, project, issue } = await seed();
    const task = await issue();
    const { port: routing, wakeup } = port();
    const applied = await routing.apply(
      company.id,
      task.id,
      { assigneeAgentId: kaito.id, projectId: project.id, adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high" } },
      { action: "task_routing.applied", comment: "Routed to Kaito (85 %)", details: { agentId: kaito.id } },
    );
    expect(applied).toBe(true);
    const [stored] = await db.select().from(issues).where(eq(issues.id, task.id));
    expect(stored).toMatchObject({
      assigneeAgentId: kaito.id,
      projectId: project.id,
      assigneeAdapterOverrides: { adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high" } },
    });
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, task.id));
    expect(comments.map((comment) => [comment.body, comment.authorType])).toEqual([["Routed to Kaito (85 %)", "system"]]);
    const actions = (await db.select().from(activityLog).where(eq(activityLog.entityId, task.id))).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["issue.updated", "task_routing.applied"]));
    expect(wakeup).toHaveBeenCalledWith(kaito.id, expect.objectContaining({ source: "assignment", reason: "issue_assigned" }));
    expect(await routing.routedBefore(company.id, task.id)).toBe(true);
  });

  it("assigns without replacing run settings already on the task (a human's or its mode's)", async () => {
    const { company, kaito, issue } = await seed();
    const opus = { adapterConfig: { model: "claude-opus-5-5", reasoningEffort: "high", provider: "anthropic" } };
    const task = await issue({ assigneeAdapterOverrides: opus });
    const { port: routing } = port();
    const applied = await routing.apply(
      company.id,
      task.id,
      { assigneeAgentId: kaito.id, adapterConfig: { model: "claude-sonnet-5", reasoningEffort: "low" } },
      { action: "task_routing.applied", comment: null, details: {} },
    );
    expect(applied).toBe(true);
    const [stored] = await db.select().from(issues).where(eq(issues.id, task.id));
    expect(stored).toMatchObject({ assigneeAgentId: kaito.id, assigneeAdapterOverrides: opus });
  });

  it("does not overwrite an assignment made meanwhile", async () => {
    const { company, kaito, paused, issue } = await seed();
    const task = await issue({ assigneeAgentId: paused.id });
    const { port: routing, wakeup } = port();
    expect(await routing.apply(company.id, task.id, { assigneeAgentId: kaito.id }, { action: "task_routing.applied", comment: null, details: {} })).toBe(false);
    expect(wakeup).not.toHaveBeenCalled();
  });

  it("remembers the agent that gave a task back", async () => {
    const { company, kaito, issue } = await seed();
    const task = await issue();
    await db.insert(activityLog).values({
      companyId: company.id,
      actorType: "agent",
      actorId: kaito.id,
      action: "issue.updated",
      entityType: "issue",
      entityId: task.id,
      details: { assigneeAgentId: null, _previous: { assigneeAgentId: kaito.id } },
    });
    expect(await port().port.lastUnassignedAgentId(company.id, task.id)).toBe(kaito.id);
  });

  it("posts a routing card once and reads it back", async () => {
    const { company, issue } = await seed();
    const task = await issue();
    const { port: routing } = port();
    const card = {
      idempotencyKey: `task-routing:${task.id}:inv1`,
      title: "Who should take this task?",
      payload: {
        version: 1,
        questions: [{ id: "assignee", prompt: "Pick the agent.", selectionMode: "single", required: true, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }],
      },
    };
    const id = await routing.postCard(company.id, task.id, card);
    expect(id).toBeTruthy();
    expect(await routing.postCard(company.id, task.id, card)).toBe(id);
    expect(await routing.pendingCard(company.id, task.id)).toBe(true);
    expect(await routing.eligibleTaskIds(company.id, 10)).toEqual([]);
    expect(await routing.card(company.id, id!)).toEqual({ issueId: task.id, idempotencyKey: card.idempotencyKey, answers: [] });
    const created = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityId, task.id), eq(activityLog.action, "issue.thread_interaction_created")));
    expect(created).toHaveLength(1);
  });
});
