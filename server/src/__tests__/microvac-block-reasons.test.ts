import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { Context } from "@deepseek-ai/cordis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agents,
  companies,
  createDb,
  heartbeatRuns,
  issueRecoveryActions,
  issueRelations,
  issues,
  issueThreadInteractions,
  projects,
} from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";
import * as defaultBlockReasons from "../microvac/block-reasons/defaults.js";
import { BlockReasonRegistry, computeBlockReasons } from "../microvac/block-reasons/registry.js";

/**
 * Block reasons are computed from data Paperclip already stores, returned on
 * issue reads and usable as a list filter, with no stored status.
 */
const support = await getEmbeddedPostgresTestSupport();
const describePostgres = support.supported ? describe : describe.skip;
if (!support.supported) console.warn(`Skipping block reason tests: ${support.reason}`);

describePostgres("block reasons through the issue routes", () => {
  let db: ReturnType<typeof createDb>;
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let kernel: { dispose(): Promise<unknown> } | undefined;
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const agentId = randomUUID();
  const otherAgentId = randomUUID();
  const id = {
    question: randomUUID(),
    questionInteraction: randomUUID(),
    agentOnlyQuestion: randomUUID(),
    closedQuestion: randomUUID(),
    failed: randomUUID(),
    recovered: randomUUID(),
    retried: randomUUID(),
    root: randomUUID(),
    middle: randomUUID(),
    leaf: randomUUID(),
    plain: randomUUID(),
    otherCompanyQuestion: randomUUID(),
    pausedBlocker: randomUUID(),
    waitsOnPaused: randomUUID(),
    snoozedBlocker: randomUUID(),
    waitsOnSnoozed: randomUUID(),
    budgetBlocker: randomUUID(),
    waitsOnBudget: randomUUID(),
  };
  const pausedProjectId = randomUUID();
  const snoozedProjectId = randomUUID();
  const budgetProjectId = randomUUID();

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("microvac-block-reasons-");
    db = createDb(database.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "Block reasons", issuePrefix: "BLK", requireBoardApprovalForNewAgents: false },
      { id: otherCompanyId, name: "Elsewhere", issuePrefix: "OTH", requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(agents).values([
      { id: agentId, companyId, name: "Coder", role: "engineer", adapterType: "hermes_local", status: "active" },
      { id: otherAgentId, companyId: otherCompanyId, name: "Other", role: "engineer", adapterType: "hermes_local", status: "active" },
    ]);
    const issue = (key: keyof typeof id, issueNumber: number, extra: Partial<typeof issues.$inferInsert> = {}) => ({
      id: id[key], companyId, title: key, identifier: `BLK-${issueNumber}`, issueNumber, status: "in_progress", assigneeAgentId: agentId, ...extra,
    });
    await db.insert(issues).values([
      issue("question", 1),
      issue("agentOnlyQuestion", 2),
      issue("closedQuestion", 3, { status: "done" }),
      issue("failed", 4),
      issue("recovered", 5, { status: "blocked" }),
      issue("retried", 6),
      issue("root", 7, { status: "blocked" }),
      issue("plain", 10, { status: "todo" }),
    ]);
    // ADR 0030: a task blocked by a task of a manually paused project says so;
    // a budget hold is not a manual pause.
    await db.insert(projects).values([
      { id: pausedProjectId, companyId, name: "Website", pauseReason: "manual", pausedAt: new Date() },
      { id: snoozedProjectId, companyId, name: "Mobile", pauseReason: "manual", pausedAt: new Date(), resumeAt: new Date("2027-06-01T00:00:00Z") },
      { id: budgetProjectId, companyId, name: "Ads", pauseReason: "budget", pausedAt: new Date() },
    ]);
    await db.insert(issues).values([
      issue("pausedBlocker", 20, { projectId: pausedProjectId, status: "todo" }),
      issue("waitsOnPaused", 21, { status: "blocked" }),
      issue("snoozedBlocker", 22, { projectId: snoozedProjectId, status: "todo" }),
      issue("waitsOnSnoozed", 23, { status: "blocked" }),
      issue("budgetBlocker", 24, { projectId: budgetProjectId, status: "todo" }),
      issue("waitsOnBudget", 25, { status: "todo" }),
    ]);
    await db.insert(issueRelations).values([
      { companyId, issueId: id.pausedBlocker, relatedIssueId: id.waitsOnPaused, type: "blocks" },
      { companyId, issueId: id.snoozedBlocker, relatedIssueId: id.waitsOnSnoozed, type: "blocks" },
      { companyId, issueId: id.budgetBlocker, relatedIssueId: id.waitsOnBudget, type: "blocks" },
    ]);
    await db.insert(issues).values(issue("middle", 8, { parentId: id.root, status: "blocked" }));
    await db.insert(issues).values(issue("leaf", 9, { parentId: id.middle }));
    await db.insert(issues).values({
      id: id.otherCompanyQuestion, companyId: otherCompanyId, title: "elsewhere", identifier: "OTH-1", issueNumber: 1,
      status: "in_progress", assigneeAgentId: otherAgentId,
    });
    const interaction = (issueId: string, company: string, extra: Partial<typeof issueThreadInteractions.$inferInsert> = {}) => ({
      companyId: company, issueId, kind: "ask_user_questions", title: "Which database?", payload: { questions: [] } as never, ...extra,
    });
    await db.insert(issueThreadInteractions).values([
      interaction(id.question, companyId, { id: id.questionInteraction, createdByAgentId: agentId }),
      interaction(id.agentOnlyQuestion, companyId, { addresseeAgentId: agentId }),
      interaction(id.closedQuestion, companyId),
      interaction(id.plain, companyId, { status: "answered" }),
      interaction(id.otherCompanyQuestion, otherCompanyId),
    ]);
    const run = (issueId: string, status: string, createdAt: Date, error?: string) => ({
      companyId, agentId, scopeKind: "issue" as const, issueId, status, createdAt, error, contextSnapshot: { issueId },
    });
    await db.insert(heartbeatRuns).values([
      run(id.failed, "failed", new Date("2026-12-01T10:00:00Z"), "hermes exited with code 1"),
      run(id.retried, "failed", new Date("2026-12-01T10:00:00Z"), "first try failed"),
      run(id.retried, "succeeded", new Date("2026-12-01T11:00:00Z")),
      run(id.leaf, "timed_out", new Date("2026-12-01T10:00:00Z")),
    ]);
    await db.insert(issueRecoveryActions).values({
      companyId, sourceIssueId: id.recovered, kind: "stranded_assigned_issue", status: "active", ownerType: "agent",
      ownerAgentId: agentId, cause: "stranded", fingerprint: `fp-${id.recovered}`, evidence: {}, nextAction: "Restart the agent",
    } as never);

    const root = new Context();
    kernel = await root.plugin({
      name: "test/block-reasons",
      async apply(ctx: Context) {
        await ctx.plugin(BlockReasonRegistry);
        await ctx.plugin(defaultBlockReasons);
      },
    });
  }, 60_000);

  afterAll(async () => {
    await kernel?.dispose();
    await database?.cleanup();
  });

  const boardActor = { type: "board", userId: "board-user", source: "local_implicit", isInstanceAdmin: true } as Express.Request["actor"];
  function app() {
    const instance = express();
    instance.use(express.json());
    instance.use((req, _res, next) => { req.actor = boardActor; next(); });
    instance.use("/api", issueRoutes(db, {} as never));
    instance.use(errorHandler);
    return instance;
  }
  const detail = (issueId: string) => request(app()).get(`/api/issues/${issueId}`);
  const list = (query: string) => request(app()).get(`/api/companies/${companyId}/issues?${query}`);

  it("reports a pending question a human must answer", async () => {
    const res = await detail(id.question);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe("in_progress");
    expect(res.body.blockReason).toEqual({
      id: "awaiting_human_answer", label: "Awaiting your answer", priority: 10, detail: { text: "Which database?", interactionId: id.questionInteraction },
    });
  });

  it("ignores requests addressed to an agent, answered requests and closed issues", async () => {
    for (const issueId of [id.agentOnlyQuestion, id.plain, id.closedQuestion]) {
      expect((await detail(issueId)).body.blockReason, issueId).toBeNull();
    }
  });

  it("reports an actual latest-run failure, not recovery bookkeeping or a failure followed by success", async () => {
    expect((await detail(id.failed)).body.blockReason).toMatchObject({
      id: "agent_failed", detail: { text: "hermes exited with code 1" },
    });
    expect((await detail(id.recovered)).body.blockReason).toBeNull();
    expect((await detail(id.retried)).body.blockReason).toBeNull();
  });

  it("reports a failed run in the reason filter but not an open recovery without a failed run", async () => {
    const failed = await list("blockReason=agent_failed");
    expect(failed.status).toBe(200);
    const matchingIds = (failed.body as { id: string }[]).map((row) => row.id);
    expect(matchingIds).toContain(id.failed);
    expect(matchingIds).not.toContain(id.recovered);
    expect(matchingIds).not.toContain(id.retried);
  });

  it("names the descendant where a sub-issue's block sits", async () => {
    const leafCause = { issueId: id.leaf, identifier: "BLK-9", title: "leaf", reasonId: "agent_failed" };
    expect((await detail(id.middle)).body.blockReason).toMatchObject({ id: "blocked_by_child", detail: leafCause });
    expect((await detail(id.root)).body.blockReason).toMatchObject({ id: "blocked_by_child", detail: leafCause });
  });

  it("adds the reason to list rows and filters the list by reason", async () => {
    const all = await list("limit=50");
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    const byId = new Map((all.body as { id: string; blockReason?: { id: string } | null }[]).map((row) => [row.id, row.blockReason?.id ?? null]));
    expect(byId.get(id.question)).toBe("awaiting_human_answer");
    expect(byId.get(id.plain)).toBeNull();

    const ids = async (query: string) => {
      const res = await list(query);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body as { id: string }[]).map((row) => row.id).sort();
    };
    expect(await ids("blockReason=awaiting_human_answer")).toEqual([id.question]);
    expect(await ids("blockReason=agent_failed")).toEqual([id.failed, id.leaf].sort());
    expect(await ids("blockReason=blocked_by_child")).toEqual([id.root, id.middle].sort());
    expect(await ids("blockReason=awaiting_human_answer,blocked_by_child")).toEqual([id.question, id.root, id.middle].sort());
    expect(await ids("blockReason=not_registered")).toEqual([]);
    expect(await ids("blockReason=blocked_by_paused_project")).toEqual([id.waitsOnPaused, id.waitsOnSnoozed].sort());
    expect(await ids("blockReason=*")).toEqual([
      id.question, id.failed, id.leaf, id.root, id.middle, id.waitsOnPaused, id.waitsOnSnoozed,
    ].sort());
  });

  it("names the paused project a blocker sits in, and its resume date", async () => {
    expect((await detail(id.waitsOnPaused)).body.blockReason).toEqual({
      id: "blocked_by_paused_project", label: "Blocked by a paused project", priority: 40,
      detail: {
        issueId: id.pausedBlocker, identifier: "BLK-20", title: "pausedBlocker", projectId: pausedProjectId, projectName: "Website",
        resumeAt: null, text: "Blocked by project Website, paused",
      },
    });
    expect((await detail(id.waitsOnSnoozed)).body.blockReason).toMatchObject({
      id: "blocked_by_paused_project",
      detail: { resumeAt: "2027-06-01T00:00:00.000Z", text: "Blocked by project Mobile, paused until 2027-06-01" },
    });
    expect((await detail(id.waitsOnBudget)).body.blockReason).toBeNull();
  });

  it("rejects a malformed filter", async () => {
    expect((await list("blockReason=Bad%20Id")).status).toBe(400);
  });

  it("stores nothing: the reason goes away once its cause does", async () => {
    await db.insert(heartbeatRuns).values({
      companyId, agentId, scopeKind: "issue", issueId: id.leaf, status: "succeeded",
      createdAt: new Date("2026-12-01T12:00:00Z"), contextSnapshot: { issueId: id.leaf },
    });
    expect((await detail(id.leaf)).body.blockReason).toBeNull();
    expect((await detail(id.root)).body.blockReason).toBeNull();
  });

  it("computes nothing once the kernel stops; a 200-task list pays well under a second for the reasons", async () => {
    const bulk = Array.from({ length: 200 }, (_, index) => ({
      id: randomUUID(), companyId, title: `bulk ${index}`, identifier: `BLK-${100 + index}`, issueNumber: 100 + index,
      status: index % 3 === 0 ? "blocked" : "in_progress", assigneeAgentId: agentId,
    }));
    await db.insert(issues).values(bulk);
    await db.insert(issueThreadInteractions).values(bulk.filter((_, index) => index % 5 === 0).map((issue) => ({
      companyId, issueId: issue.id, kind: "ask_user_questions", title: "Bulk question", payload: { questions: [] } as never,
    })));
    const medianListMs = async () => {
      const samples: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        const started = performance.now();
        const res = await list("limit=500");
        samples.push(performance.now() - started);
        expect(res.status).toBe(200);
        expect(res.body.length).toBeGreaterThanOrEqual(200);
      }
      return samples.sort((a, b) => a - b)[2];
    };
    const withReasons = await medianListMs();
    await kernel!.dispose();
    kernel = undefined;
    expect(computeBlockReasons({ db, companyId }, [])).toBeNull();
    expect((await detail(id.question)).body).not.toHaveProperty("blockReason");
    const withoutReasons = await medianListMs();
    console.info(`block reasons on a ${200 + 10}-task list: ${withoutReasons.toFixed(1)} ms without, ${withReasons.toFixed(1)} ms with`);
    expect(withReasons - withoutReasons).toBeLessThan(1_000);
  });
});
