import { randomUUID } from "node:crypto";
import { agents, companies, createDb, heartbeatRuns, issueComments, issueWorkProducts, issues } from "@paperclipai/db";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { LOW_TRUST_QUARANTINED_BODY } from "../../services/source-trust.js";
import { loadRecentIssueRuns, loadRecentIssueRunsSafely } from "./load.js";

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("loadRecentIssueRuns", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("microvac-recent-runs-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(async () => {
    await db.delete(issueComments);
    await db.delete(issueWorkProducts);
    await db.delete(heartbeatRuns);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany(name: string) {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name, issuePrefix: `R${companyId.slice(0, 5).toUpperCase()}` });
    const [agent] = await db.insert(agents).values({ companyId, name: `${name} engineer`, role: "engineer", adapterType: "process" })
      .returning({ id: agents.id });
    const [issue] = await db.insert(issues).values({ companyId, title: "Adopted run output is lost", assigneeAgentId: agent!.id })
      .returning({ id: issues.id });
    return { companyId, agentId: agent!.id, issueId: issue!.id };
  }

  async function seedRun(scope: { companyId: string; agentId: string; issueId: string }, minute: number, values: Partial<typeof heartbeatRuns.$inferInsert> = {}) {
    const id = randomUUID();
    const at = new Date(Date.UTC(2026, 11, 4, 1, minute));
    await db.insert(heartbeatRuns).values({
      id, companyId: scope.companyId, agentId: scope.agentId, contextSnapshot: { issueId: scope.issueId },
      status: "succeeded", createdAt: at, startedAt: at, finishedAt: new Date(at.getTime() + 30_000), ...values,
    });
    return id;
  }

  async function seedComment(scope: { companyId: string; agentId: string; issueId: string }, runId: string, minute: number, body: string, values: Partial<typeof issueComments.$inferInsert> = {}) {
    await db.insert(issueComments).values({
      companyId: scope.companyId, issueId: scope.issueId, authorAgentId: scope.agentId, authorType: "agent",
      createdByRunId: runId, body, createdAt: new Date(Date.UTC(2026, 11, 4, 1, minute, 20)), ...values,
    });
  }

  it("returns the last three started runs but the current one, each with its agent's last comment", async () => {
    const scope = await seedCompany("Acme");
    const oldest = await seedRun(scope, 1);
    const failed = await seedRun(scope, 2, { status: "failed", errorCode: "process_lost" });
    const silent = await seedRun(scope, 3);
    const answered = await seedRun(scope, 4);
    await seedRun(scope, 5, { status: "queued", startedAt: null, finishedAt: null });
    const current = await seedRun(scope, 6, { status: "running", finishedAt: null });
    await seedComment(scope, answered, 4, "First note");
    await seedComment(scope, answered, 5, "Fix merged in #74");
    await seedComment(scope, failed, 2, "Deleted note", { deletedAt: new Date() });
    await seedComment(scope, failed, 2, "Board says hi", { authorAgentId: null, authorUserId: "board", authorType: "user" });
    await seedComment(scope, oldest, 1, "Oldest note");

    const result = await loadRecentIssueRuns(db, { ...scope, currentRunId: current, exposeLowTrustRaw: false });

    expect(result.runs.map((run) => [run.id, run.status, run.errorCode, run.agentName, run.lastComment])).toEqual([
      [answered, "succeeded", null, "Acme engineer", "Fix merged in #74"],
      [silent, "succeeded", null, "Acme engineer", null],
      [failed, "failed", "process_lost", "Acme engineer", null],
    ]);
    expect(result.runs[0]!.finishedAt).toEqual(new Date(Date.UTC(2026, 11, 4, 1, 4, 30)));
  });

  it("reads linked pull requests with their recorded state, and never another company's data", async () => {
    const scope = await seedCompany("Acme");
    const other = await seedCompany("Globex");
    const run = await seedRun(scope, 1);
    // Another company's run, comment and pull request on its own task.
    const foreignRun = await seedRun(other, 2);
    await seedComment(other, foreignRun, 2, "Globex secret note");
    await db.insert(issueWorkProducts).values([
      { companyId: scope.companyId, issueId: scope.issueId, type: "pull_request", provider: "github", title: "fix: read adopted output",
        status: "active", url: "https://github.com/acme/app/pull/74",
        metadata: { repo: "acme/app", number: 74, state: "merged" }, updatedAt: new Date(Date.UTC(2026, 11, 4, 2)) },
      { companyId: scope.companyId, issueId: scope.issueId, type: "pull_request", provider: "github", title: "draft attempt",
        status: "closed", url: "https://github.com/acme/app/pull/70", updatedAt: new Date(Date.UTC(2026, 11, 4, 1)) },
      { companyId: scope.companyId, issueId: scope.issueId, type: "pull_request", provider: "github", title: "archived",
        status: "archived", url: "https://github.com/acme/app/pull/60" },
      { companyId: scope.companyId, issueId: scope.issueId, type: "branch", provider: "github", title: "a branch", status: "active" },
      { companyId: other.companyId, issueId: other.issueId, type: "pull_request", provider: "github", title: "Globex PR", status: "active" },
    ]);

    const result = await loadRecentIssueRuns(db, { ...scope, currentRunId: randomUUID(), exposeLowTrustRaw: false });
    expect(result.runs.map((entry) => entry.id)).toEqual([run]);
    expect(result.pullRequests).toEqual([
      { title: "fix: read adopted output", url: "https://github.com/acme/app/pull/74", state: "merged", repo: "acme/app", number: 74 },
      { title: "draft attempt", url: "https://github.com/acme/app/pull/70", state: "closed", repo: null, number: null },
    ]);

    // A forged company id on the right task reads nothing.
    const forged = await loadRecentIssueRuns(db, { companyId: other.companyId, issueId: scope.issueId, currentRunId: randomUUID(), exposeLowTrustRaw: false });
    expect(forged).toEqual({ runs: [], pullRequests: [] });
  });

  it("redacts a quarantined low-trust comment unless the wake itself is low-trust", async () => {
    const scope = await seedCompany("Acme");
    const run = await seedRun(scope, 1);
    await seedComment(scope, run, 1, "untrusted output", { sourceTrust: { preset: "low_trust_review", disposition: "quarantined" } });
    const read = (exposeLowTrustRaw: boolean) =>
      loadRecentIssueRuns(db, { ...scope, currentRunId: randomUUID(), exposeLowTrustRaw }).then((result) => result.runs[0]!.lastComment);
    expect(await read(false)).toBe(LOW_TRUST_QUARANTINED_BODY);
    expect(await read(true)).toBe("untrusted output");
  });

  it("reads runs through the company and task index", async () => {
    const scope = await seedCompany("Acme");
    await seedRun(scope, 1);
    await db.execute(sql`analyze heartbeat_runs`);
    // One connection: a pooled `set` would not reach the explain.
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      return tx.execute(sql`explain select id from heartbeat_runs
        where company_id = ${scope.companyId} and issue_id = ${scope.issueId} and started_at is not null
        order by created_at desc, id desc limit 3`);
    });
    expect(JSON.stringify(plan)).toContain("heartbeat_runs_company_issue_created_idx");
  });

  it("degrades to no section when the read fails", async () => {
    const scope = await seedCompany("Acme");
    expect(await loadRecentIssueRunsSafely(db, { ...scope, currentRunId: "not-a-uuid", exposeLowTrustRaw: false })).toBeNull();
  });
});
