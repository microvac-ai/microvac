import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  approvals,
  companies,
  createDb,
  heartbeatRuns,
  projects,
} from "@paperclipai/db";
import { PROJECT_PAUSED_BY_HUMAN_CODE, PROJECT_RESUME_APPROVAL_KIND, PROJECT_RESUME_NOTICE_KIND } from "@paperclipai/shared";
import {
  EMBEDDED_POSTGRES_TEST_TIMEOUT_MS,
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { uniqueIssuePrefix } from "../../__tests__/helpers/issue-prefix.js";
import { approvalService } from "../../services/approvals.js";
import { authorizationService } from "../../services/authorization.js";
import { projectPauseService } from "./service.js";

const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_INTERACTIONS_TEST_DATABASE_URL");
const support = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

const DAY = 24 * 60 * 60 * 1000;

describeEmbeddedPostgres("manual project pause and snooze (ADR 0030)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    if (externalUrl) await applyPendingMigrations(externalUrl);
    else tempDb = await startEmbeddedPostgresTestDatabase("microvac-project-pause-");
    db = createDb(externalUrl ?? tempDb!.connectionString);
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await db.delete(approvals);
    await db.delete(activityLog);
    await db.delete(heartbeatRuns);
    await db.delete(projects);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  async function seed(prefs?: typeof companies.$inferInsert["projectPausePrefs"]) {
    const [company] = await db.insert(companies).values({
      name: `Pause ${randomUUID().slice(0, 6)}`, issuePrefix: uniqueIssuePrefix("PP"), ...(prefs ? { projectPausePrefs: prefs } : {}),
    }).returning();
    const [project] = await db.insert(projects).values({ companyId: company!.id, name: "Site", status: "in_progress" }).returning();
    const agent = async (role: string) => (await db.insert(agents).values({
      companyId: company!.id, name: `${role} ${randomUUID().slice(0, 4)}`, role, adapterType: "process",
    }).returning())[0]!;
    return { company: company!, project: project!, agent };
  }

  const user = { type: "user" as const, id: "board-user" };
  const reload = async (id: string) => (await db.select().from(projects).where(eq(projects.id, id)))[0]!;

  it("records who paused, the note and the snooze date without touching the status", async () => {
    const { project } = await seed();
    const svc = projectPauseService(db);
    const resumeAt = new Date(Date.now() + 7 * DAY);
    await svc.snooze(project.id, user, { resumeAt, resumeBehaviour: "ask", note: " Back in a week " });

    const row = await reload(project.id);
    expect(row).toMatchObject({
      status: "in_progress", pauseReason: "manual", pausedByActorType: "user", pausedByActorId: "board-user",
      pauseNote: "Back in a week", resumeBehaviour: "ask",
    });
    expect(row.pausedAt).toBeInstanceOf(Date);
    expect(row.resumeAt?.getTime()).toBe(resumeAt.getTime());
    const [activity] = await db.select().from(activityLog).where(eq(activityLog.entityId, project.id));
    expect(activity).toMatchObject({ action: "project.snoozed", actorType: "user", actorId: "board-user" });

    await svc.resume(project.id, user);
    expect(await reload(project.id)).toMatchObject({
      status: "in_progress", pauseReason: null, pausedAt: null, resumeAt: null, pausedByActorType: null, pauseNote: null, resumeBehaviour: null,
    });
  });

  it("refuses a snooze date in the past and a resume of a project that is not manually paused", async () => {
    const { project } = await seed();
    const svc = projectPauseService(db);
    await expect(svc.snooze(project.id, user, { resumeAt: new Date(Date.now() - 1000) })).rejects.toMatchObject({ status: 422 });
    await expect(svc.resume(project.id, user)).rejects.toMatchObject({ status: 409 });

    // A budget hold is lifted by the budget, never by Resume.
    await db.update(projects).set({ pauseReason: "budget", pausedAt: new Date() }).where(eq(projects.id, project.id));
    await expect(svc.resume(project.id, user)).rejects.toMatchObject({ status: 409 });
    // A manual pause takes over the budget hold.
    await svc.pause(project.id, user, {});
    expect((await reload(project.id)).pauseReason).toBe("manual");
  });

  it("lets an agent lift an agent's pause but not a person's", async () => {
    const { project, agent } = await seed();
    const ceo = await agent("ceo");
    const svc = projectPauseService(db);
    const asAgent = { type: "agent" as const, id: ceo.id };

    await svc.pause(project.id, user, { note: "Holiday" });
    await expect(svc.resume(project.id, asAgent)).rejects.toMatchObject({
      status: 403, details: { code: PROJECT_PAUSED_BY_HUMAN_CODE },
    });
    await expect(svc.snooze(project.id, asAgent, { resumeAt: new Date(Date.now() + DAY) })).rejects.toMatchObject({ status: 403 });
    expect((await reload(project.id)).pausedByActorType).toBe("user");

    await svc.resume(project.id, user);
    await svc.pause(project.id, asAgent, {});
    await svc.resume(project.id, asAgent);
    expect((await reload(project.id)).pausedAt).toBeNull();
  });

  it("turns an agent's reopen request into one « Resume project X? » card that resumes on approval", async () => {
    const { project, agent } = await seed();
    const engineer = await agent("engineer");
    const svc = projectPauseService(db);
    await svc.pause(project.id, user, {});

    const card = await svc.askToResume(project.id, "The client answered", engineer.id);
    expect(card).toMatchObject({ type: "request_board_approval", status: "pending", requestedByAgentId: engineer.id });
    expect(card!.payload).toMatchObject({ kind: PROJECT_RESUME_APPROVAL_KIND, projectId: project.id });
    expect(await svc.askToResume(project.id, "Again", engineer.id)).toBeNull();
    const [logged] = await db.select().from(activityLog).where(eq(activityLog.action, "project.reopen_requested"));
    expect(logged).toMatchObject({ actorType: "agent", actorId: engineer.id, entityId: project.id });

    await approvalService(db).approve(card!.id, "board-user");
    expect((await reload(project.id)).pausedAt).toBeNull();
  });

  it("resumes a manually paused project when a person reactivates it with a task, never a budget hold", async () => {
    const { project } = await seed();
    const svc = projectPauseService(db);
    await svc.pause(project.id, user, {});
    await svc.reactivateForTask(project.id, "board-user");
    expect((await reload(project.id)).pausedAt).toBeNull();

    await db.update(projects).set({ pauseReason: "budget", pausedAt: new Date() }).where(eq(projects.id, project.id));
    await svc.reactivateForTask(project.id, "board-user");
    expect((await reload(project.id)).pauseReason).toBe("budget");
  });

  it("gives projects:pause to the CEO by default and to no other agent", async () => {
    const { company, project, agent } = await seed();
    const ceo = await agent("ceo");
    const engineer = await agent("engineer");
    const authz = authorizationService(db);
    const decide = (agentId: string) => authz.decide({
      actor: { type: "agent", agentId, companyId: company.id, source: "agent_jwt" },
      action: "projects:pause",
      resource: { type: "project", companyId: company.id, projectId: project.id },
    });
    expect((await decide(ceo.id)).allowed).toBe(true);
    expect((await decide(engineer.id)).allowed).toBe(false);
  });

  it("stops the project's runs in progress only when asked", async () => {
    const { company, project, agent } = await seed();
    const engineer = await agent("engineer");
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: runId, companyId: company.id, agentId: engineer.id, status: "running", contextSnapshot: { projectId: project.id },
    });
    const cancelled: string[] = [];
    const svc = projectPauseService(db, { cancelRun: async (id) => { cancelled.push(id); } });

    await svc.pause(project.id, user, {});
    expect(cancelled).toEqual([]);
    const { stoppedRunIds } = await svc.pause(project.id, user, { stopActiveRuns: true });
    expect(stoppedRunIds).toEqual([runId]);
    expect(cancelled).toEqual([runId]);
  });

  it("applies the resume behaviour when a snooze ends, including dates missed while down", async () => {
    const svc = projectPauseService(db);
    const notify = await seed();
    const silent = await seed({ resumeBehaviour: "resume_silent", reactivateOnTaskDefault: false });
    const ask = await seed();
    const later = await seed();
    for (const { project } of [notify, silent, ask, later]) {
      await svc.snooze(project.id, user, { resumeAt: new Date(Date.now() + DAY), resumeBehaviour: project === ask.project ? "ask" : null });
    }
    // The snooze dates passed (e.g. while the server was down).
    const past = new Date(Date.now() - DAY);
    for (const { project } of [notify, silent, ask]) {
      await db.update(projects).set({ resumeAt: past }).where(eq(projects.id, project.id));
    }
    expect((await svc.snoozeDeadlines(notify.company.id))[0]!.dueAt).toBe(past.getTime());

    const handled = await svc.resumeDue(new Date());
    expect(handled).toHaveLength(3);

    expect((await reload(notify.project.id)).pausedAt).toBeNull();
    expect((await reload(silent.project.id)).pausedAt).toBeNull();
    const asked = await reload(ask.project.id);
    expect(asked).toMatchObject({ pauseReason: "manual", resumeAt: null });
    expect((await reload(later.project.id)).pauseReason).toBe("manual");

    const cards = await db.select().from(approvals);
    expect(cards.map((card) => [card.companyId, card.payload.kind])).toEqual(expect.arrayContaining([
      [notify.company.id, PROJECT_RESUME_NOTICE_KIND],
      [ask.company.id, PROJECT_RESUME_APPROVAL_KIND],
    ]));
    expect(cards).toHaveLength(2);

    // Nothing is asked twice, and the ended snooze leaves no deadline behind.
    expect(await svc.resumeDue(new Date())).toEqual([]);
    expect(await svc.snoozeDeadlines(ask.company.id)).toEqual([]);

    // Approving « Resume project X? » resumes it.
    const card = cards.find((row) => row.payload.kind === PROJECT_RESUME_APPROVAL_KIND)!;
    await approvalService(db).approve(card.id, "board-user");
    expect((await reload(ask.project.id)).pausedAt).toBeNull();
  });
});
