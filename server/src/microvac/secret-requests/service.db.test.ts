import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  companySecretBindings,
  companySecrets,
  createDb,
  goals,
  issueComments,
  issueThreadInteractions,
  issues,
  microvacSecretScopes,
} from "@paperclipai/db";
import { SECRET_REQUEST_EXPIRY_MS } from "@paperclipai/shared";
import {
  EMBEDDED_POSTGRES_TEST_TIMEOUT_MS,
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { secretService } from "../../services/secrets.js";
import { secretRequestService, withSecretScopeEnv } from "./service.js";

const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_INTERACTIONS_TEST_DATABASE_URL");
const support = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

const VALUE = "sk-live-microvac-0019-do-not-leak";

describeEmbeddedPostgres("secret requests (ADR 0019)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const keyDir = path.join(os.tmpdir(), `microvac-secret-requests-${randomUUID()}`);

  beforeAll(async () => {
    mkdirSync(keyDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(keyDir, "master.key");
    if (externalUrl) await applyPendingMigrations(externalUrl);
    else tempDb = await startEmbeddedPostgresTestDatabase("microvac-secret-requests-");
    db = createDb(externalUrl ?? tempDb!.connectionString);
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await db.delete(issueThreadInteractions);
    await db.delete(issueComments);
    await db.delete(activityLog);
    await db.delete(microvacSecretScopes);
    await db.delete(companySecretBindings);
    await db.delete(companySecrets);
    await db.delete(issues);
    await db.delete(goals);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(keyDir, { recursive: true, force: true });
  });

  async function addAgent(companyId: string, name: string, adapterConfig: Record<string, unknown> = {}) {
    const id = randomUUID();
    await db.insert(agents).values({ id, companyId, name, role: "engineer", adapterType: "codex_local", adapterConfig });
    return id;
  }

  async function seed() {
    const companyId = randomUUID();
    const goalId = randomUUID();
    const issueId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Microvac",
      issuePrefix: `S${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    const requester = await addAgent(companyId, "Requester");
    const other = await addAgent(companyId, "Other");
    await db.insert(goals).values({ id: goalId, companyId, title: "Secrets", level: "task", status: "active" });
    await db.insert(issues).values({
      id: issueId, companyId, goalId, title: "Connect OpenAI", status: "in_progress", priority: "medium", assigneeAgentId: requester,
    });
    return { issue: { id: issueId, companyId }, requester, other };
  }

  async function request(issue: { id: string; companyId: string }, agentId: string, suggestedScope = { kind: "requester" as const }) {
    return issueThreadInteractionService(db).create(issue, {
      kind: "request_secret",
      continuationPolicy: "wake_assignee",
      payload: { name: "openai/api-key", description: "OpenAI key", justification: "Call the embeddings API", suggestedScope },
    } as never, { agentId });
  }

  it("stores the request without a value, with the requester taken from the actor", async () => {
    const { issue, requester } = await seed();
    const card = await request(issue, requester);
    expect(card).toMatchObject({
      kind: "request_secret",
      status: "pending",
      resolverPolicy: "human_only",
      payload: { name: "openai/api-key", envKey: "OPENAI_API_KEY", requesterAgentId: requester },
    });
  });

  it("saves the value in the vault only and binds the requester; the value never lands in interactions, comments or activity", async () => {
    const { issue, requester, other } = await seed();
    const card = await request(issue, requester);
    const answered = await secretRequestService(db).fulfil(issue, card.id, { value: VALUE, scope: { kind: "requester" } }, { userId: "local-board" });
    expect(answered).toMatchObject({ status: "answered", result: { outcome: "set", envKey: "OPENAI_API_KEY", boundAgentIds: [requester] } });
    const secretId = answered.result!.secretId!;

    const stored = JSON.stringify([
      await db.select().from(issueThreadInteractions),
      await db.select().from(issueComments),
      await db.select().from(activityLog),
      await db.select().from(microvacSecretScopes),
      await db.select().from(companySecretBindings),
      answered,
    ]);
    expect(stored).not.toContain(VALUE);

    const bindings = await db.select().from(companySecretBindings).where(eq(companySecretBindings.secretId, secretId));
    expect(bindings.map((row) => [row.targetId, row.configPath])).toEqual([[requester, "env.OPENAI_API_KEY"]]);

    const runConfig = await withSecretScopeEnv(db, { companyId: issue.companyId, agentId: requester, lowTrust: false }, {});
    const resolved = await secretService(db).resolveAdapterConfigForRuntime(issue.companyId, runConfig, {
      consumerType: "agent", consumerId: requester, actorType: "agent", actorId: requester,
    });
    expect(resolved.config.env).toEqual({ OPENAI_API_KEY: VALUE });
    expect(await withSecretScopeEnv(db, { companyId: issue.companyId, agentId: other, lowTrust: false }, {})).toEqual({});
    expect(await withSecretScopeEnv(db, { companyId: issue.companyId, agentId: requester, lowTrust: true }, {})).toEqual({});
  });

  it("scope all reaches an agent hired after the secret", async () => {
    const { issue, requester } = await seed();
    const card = await request(issue, requester, { kind: "all" } as never);
    await secretRequestService(db).fulfil(issue, card.id, { value: VALUE, scope: { kind: "all" } }, { userId: "local-board" });
    const hired = await addAgent(issue.companyId, "Hired later");
    const runConfig = await withSecretScopeEnv(db, { companyId: issue.companyId, agentId: hired, lowTrust: false }, { env: { OTHER: { type: "plain", value: "x" } } });
    const resolved = await secretService(db).resolveAdapterConfigForRuntime(issue.companyId, runConfig, {
      consumerType: "agent", consumerId: hired, actorType: "agent", actorId: hired,
    });
    expect(resolved.config.env).toEqual({ OTHER: "x", OPENAI_API_KEY: VALUE });
  });

  it("keeps an agent's own variable and reports it as a conflict", async () => {
    const { issue, requester } = await seed();
    const own = await addAgent(issue.companyId, "Own key", { env: { OPENAI_API_KEY: { type: "plain", value: "mine" } } });
    const card = await request(issue, requester);
    const answered = await secretRequestService(db).fulfil(issue, card.id, { value: VALUE, scope: { kind: "all" } }, { userId: "local-board" });
    expect(answered.result!.conflictAgentIds).toEqual([own]);
    const runConfig = await withSecretScopeEnv(db, { companyId: issue.companyId, agentId: own, lowTrust: false }, { env: { OPENAI_API_KEY: { type: "plain", value: "mine" } } });
    expect(runConfig).toEqual({ env: { OPENAI_API_KEY: { type: "plain", value: "mine" } } });
  });

  it("changes the scope from the Secrets page and drops bindings outside it", async () => {
    const { issue, requester, other } = await seed();
    const card = await request(issue, requester);
    const answered = await secretRequestService(db).fulfil(issue, card.id, { value: VALUE, scope: { kind: "requester" } }, { userId: "local-board" });
    const secretId = answered.result!.secretId!;
    const svc = secretRequestService(db);
    await svc.setScope(issue.companyId, secretId, { scope: { kind: "agents", agentIds: [other] } }, { userId: "local-board" });
    expect(await svc.listScopes(issue.companyId)).toEqual([{ secretId, scope: "agents", envKey: "OPENAI_API_KEY", agentIds: [other] }]);
    const bindings = await db.select().from(companySecretBindings).where(eq(companySecretBindings.secretId, secretId));
    expect(bindings.map((row) => row.targetId)).toEqual([other]);
    await expect(svc.setScope(issue.companyId, secretId, { scope: { kind: "agents", agentIds: [randomUUID()] } }, { userId: "local-board" }))
      .rejects.toMatchObject({ status: 422 });
  });

  it("defaults the envKey of a pre-existing secret to its UPPER_SNAKE name, not its lowercase key", async () => {
    const { issue, requester } = await seed();
    const created = await secretService(db).create(
      issue.companyId,
      { name: "OVH_CONSUMER_KEY", key: "ovh_consumer_key", provider: "local_encrypted", value: VALUE, description: null },
      { userId: "local-board", agentId: null },
    );
    const svc = secretRequestService(db);
    const applied = await svc.setScope(issue.companyId, created.id, { scope: { kind: "agents", agentIds: [requester] } }, { userId: "local-board" });
    expect(applied.envKey).toBe("OVH_CONSUMER_KEY");
    expect(await svc.listScopes(issue.companyId)).toEqual([
      { secretId: created.id, scope: "agents", envKey: "OVH_CONSUMER_KEY", agentIds: [requester] },
    ]);
    const bindings = await db.select().from(companySecretBindings).where(eq(companySecretBindings.secretId, created.id));
    expect(bindings.map((row) => row.configPath)).toEqual(["env.OVH_CONSUMER_KEY"]);
  });

  it("refuses, then expires pending requests after 14 days", async () => {
    const { issue, requester } = await seed();
    const svc = secretRequestService(db);
    const refused = await svc.refuse(issue, (await request(issue, requester)).id, "Not now", { userId: "local-board" });
    expect(refused).toMatchObject({ status: "rejected", result: { outcome: "refused", reason: "Not now", secretId: null } });

    const pending = await request(issue, requester);
    const [deadline] = await svc.expiryDeadlines(issue.companyId);
    expect(deadline.companyId).toBe(issue.companyId);
    expect(Math.abs(deadline.dueAt - (Date.now() + SECRET_REQUEST_EXPIRY_MS))).toBeLessThan(60_000);
    expect(await svc.expireDue(new Date(Date.now() + SECRET_REQUEST_EXPIRY_MS - 60_000))).toEqual([]);
    const expired = await svc.expireDue(new Date(Date.now() + SECRET_REQUEST_EXPIRY_MS + 60_000));
    expect(expired.map((row) => [row.id, row.status, row.result?.outcome])).toEqual([[pending.id, "expired", "expired"]]);
    expect(await db.select().from(companySecrets)).toEqual([]);
  });
});
