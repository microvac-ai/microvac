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
  companySecretProviderConfigs,
  companySecretVersions,
  companySecrets,
  createDb,
  goals,
  heartbeatRuns,
  issueComments,
  issueThreadInteractions,
  issues,
  microvacSecretScopes,
} from "@paperclipai/db";
import {
  EMBEDDED_POSTGRES_TEST_TIMEOUT_MS,
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { provideSecretProvider } from "../../secrets/provider-registry.js";
import { SealedVaultError, SecretProviderClientError, type SecretProviderModule } from "../../secrets/types.js";
import { classifySealedVaultFailure, ConfigurationIncompleteFailure } from "../../services/heartbeat/run-preparation.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { secretService } from "../../services/secrets.js";
import { secretRequestService } from "../secret-requests/service.js";
import { runVaultAction } from "./actions.js";
import { migrateLocalSecretsToVault } from "./migrate.js";
import { vaultSealed } from "./block-reason.js";
import { attachSecretProvidersDatabase, detachSecretProvidersDatabase } from "./host.js";
import { postVaultUnlockCard, sealedVaultNotifier } from "./sealed.js";
import { setSealedVaultNotifier } from "./sealed-notice.js";

const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_INTERACTIONS_TEST_DATABASE_URL");
const support = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

const PROVIDER = "microvac_fake_vault";
const PASSWORD = "fake-unlock-password-«redacted»";
const VALUE = "fake-secret-value-«redacted»";

/** A plugin-provided vault: sealed until `unlock` gets PASSWORD. Values live in memory. */
function fakeVault() {
  const state = { unlocked: false, items: new Map<string, string>() };
  const module = {
    id: PROVIDER,
    descriptor: () => ({
      id: PROVIDER,
      label: "Fake vault",
      requiresExternalRef: false,
      supportsManagedValues: true,
      supportsExternalReferences: true,
      configured: true,
    }),
    validateConfig: async () => ({ ok: true, warnings: [] }),
    async createSecret(input: { value: string; providerConfig?: { id: string } | null }) {
      if (!state.unlocked) throw new SealedVaultError({ provider: PROVIDER, providerConfigId: input.providerConfig?.id ?? null, operation: "create" });
      const ref = randomUUID();
      state.items.set(ref, input.value);
      return { material: { ref }, valueSha256: "sha", externalRef: ref, providerVersionRef: null };
    },
    async createVersion() {
      throw new Error("unused");
    },
    async resolveVersion(input: { externalRef: string | null; providerConfig?: { id: string } | null }) {
      if (!state.unlocked) throw new SealedVaultError({ provider: PROVIDER, providerConfigId: input.providerConfig?.id ?? null, operation: "resolve" });
      return state.items.get(input.externalRef ?? "") ?? "";
    },
    async deleteOrArchive() {},
    async healthCheck() {
      return { provider: PROVIDER, status: state.unlocked ? "ok" : "warn", message: state.unlocked ? "unlocked" : "sealed", details: { code: state.unlocked ? "provider_ready" : "vault_sealed" } };
    },
    async runAction(input: { action: string; input: Record<string, unknown> }) {
      if (input.action === "credentials") return { result: { saved: true }, configPatch: { clientIdSecretId: "00000000-0000-4000-8000-000000000001" } };
      if (input.action !== "unlock") throw new SecretProviderClientError({ code: "invalid_request", provider: PROVIDER, operation: input.action, message: "Unknown action" });
      if (input.input.password !== PASSWORD) {
        throw new SecretProviderClientError({ code: "access_denied", provider: PROVIDER, operation: "unlock", message: "Wrong master password" });
      }
      state.unlocked = true;
      return { result: { status: "unlocked" }, unlocked: true };
    },
  } as unknown as SecretProviderModule;
  return { module, state };
}

describeEmbeddedPostgres("sealed vault (ADR 0023)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const keyDir = path.join(os.tmpdir(), `microvac-sealed-vault-${randomUUID()}`);
  const wakeups: Array<{ agentId: string; reason: string; payload: Record<string, unknown> }> = [];
  let vault = fakeVault();
  let unprovide: (() => void) | null = null;

  beforeAll(async () => {
    mkdirSync(keyDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(keyDir, "master.key");
    if (externalUrl) await applyPendingMigrations(externalUrl);
    else tempDb = await startEmbeddedPostgresTestDatabase("microvac-sealed-vault-");
    db = createDb(externalUrl ?? tempDb!.connectionString);
    attachSecretProvidersDatabase(db, {
      wakeup: async (agentId, options) => {
        wakeups.push({ agentId, reason: options.reason, payload: options.payload });
      },
    });
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterEach(async () => {
    unprovide?.();
    unprovide = null;
    wakeups.length = 0;
    await db.delete(heartbeatRuns);
    await db.delete(issueThreadInteractions);
    await db.delete(issueComments);
    await db.delete(activityLog);
    await db.delete(microvacSecretScopes);
    await db.delete(companySecretBindings);
    await db.delete(companySecretVersions);
    await db.delete(companySecrets);
    await db.delete(companySecretProviderConfigs);
    await db.delete(issues);
    await db.delete(goals);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    detachSecretProvidersDatabase();
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(keyDir, { recursive: true, force: true });
  });

  async function seed() {
    vault = fakeVault();
    unprovide = provideSecretProvider(vault.module);
    const companyId = randomUUID();
    const goalId = randomUUID();
    const issueId = randomUUID();
    const agentId = randomUUID();
    const vaultId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Microvac",
      issuePrefix: `V${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(agents).values({ id: agentId, companyId, name: "Worker", role: "engineer", adapterType: "codex_local", adapterConfig: {} });
    await db.insert(goals).values({ id: goalId, companyId, title: "Secrets", level: "task", status: "active" });
    await db.insert(issues).values({ id: issueId, companyId, goalId, title: "Deploy", status: "in_progress", priority: "medium", assigneeAgentId: agentId });
    await db.insert(companySecretProviderConfigs).values({ id: vaultId, companyId, provider: PROVIDER, displayName: "Team vault", isDefault: true, config: {} });
    return { issue: { id: issueId, companyId }, agentId, vaultId };
  }

  async function parkedRun(input: { companyId: string; agentId: string; issueId: string; vaultId: string }) {
    const id = randomUUID();
    await db.insert(heartbeatRuns).values({
      id,
      companyId: input.companyId,
      agentId: input.agentId,
      status: "failed",
      errorCode: "configuration_incomplete",
      contextSnapshot: { issueId: input.issueId },
      resultJson: { configurationIncomplete: { reason: "vault_sealed", issueId: input.issueId, provider: PROVIDER, providerConfigId: input.vaultId } },
    });
    return id;
  }

  it("parks a run that meets a sealed vault as configuration_incomplete / vault_sealed and asks a human", async () => {
    const notices: unknown[] = [];
    const restore = setSealedVaultNotifier((notice) => notices.push(notice));
    try {
      const sealed = new SealedVaultError({ provider: PROVIDER, providerConfigId: "vault-1", operation: "resolve" });
      const parked = classifySealedVaultFailure(Promise.reject(new Error("wrapped", { cause: sealed })), {
        companyId: "c", agentId: "a", issueId: "i",
      });
      await expect(parked).rejects.toBeInstanceOf(ConfigurationIncompleteFailure);
      await expect(parked).rejects.toMatchObject({
        code: "configuration_incomplete",
        resultJson: { configurationIncomplete: { reason: "vault_sealed", issueId: "i", provider: PROVIDER, providerConfigId: "vault-1" } },
      });
      expect(notices).toEqual([{ companyId: "c", issueId: "i", providerConfigId: "vault-1" }]);
      const other = new Error("other");
      await expect(classifySealedVaultFailure(Promise.reject(other), { companyId: "c", agentId: "a", issueId: null })).rejects.toBe(other);
    } finally {
      restore();
    }
  });

  it("resolution through the core raises the sealed error with the vault id", async () => {
    const { issue, vaultId } = await seed();
    vault.state.unlocked = true;
    const created = await secretService(db).create(issue.companyId, { name: "API_KEY", provider: PROVIDER, providerConfigId: vaultId, value: VALUE } as never);
    vault.state.unlocked = false;
    await expect(secretService(db).resolveSecretValue(issue.companyId, created.id, "latest"))
      .rejects.toMatchObject({ status: 423 });
  });

  it("posts one unlock card per vault and issue, and the board shows the issue as vault sealed", async () => {
    const { issue, vaultId } = await seed();
    const first = await postVaultUnlockCard(db, { companyId: issue.companyId, issueId: issue.id, providerConfigId: vaultId });
    const second = await postVaultUnlockCard(db, { companyId: issue.companyId, issueId: issue.id, providerConfigId: vaultId });
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    const [card] = await db.select().from(issueThreadInteractions);
    expect(card).toMatchObject({ kind: "request_secret", status: "pending", payload: { vaultUnlock: { providerConfigId: vaultId, provider: PROVIDER, vaultName: "Team vault" } } });
    const reasons = await vaultSealed.detect([{ id: issue.id } as never], { db, companyId: issue.companyId } as never);
    expect(reasons.get(issue.id)).toMatchObject({ interactionId: first });
    expect(await vaultSealed.candidates!({ db, companyId: issue.companyId } as never)).toEqual([issue.id]);
  });

  it("the notifier posts the card on the parked run's issue", async () => {
    const { issue, vaultId } = await seed();
    sealedVaultNotifier(db)({ companyId: issue.companyId, issueId: issue.id, providerConfigId: vaultId });
    await expect.poll(async () => (await db.select().from(issueThreadInteractions)).length).toBe(1);
  });

  it("an agent cannot ask for an unlock password", async () => {
    const { issue, agentId, vaultId } = await seed();
    const card = await issueThreadInteractionService(db).create(issue, {
      kind: "request_secret",
      continuationPolicy: "wake_assignee",
      payload: {
        name: "vault/unlock", description: null, justification: "please", suggestedScope: { kind: "requester" },
        vaultUnlock: { providerConfigId: vaultId, provider: PROVIDER, vaultName: "Team vault" },
      },
    } as never, { agentId });
    expect((card.payload as Record<string, unknown>).vaultUnlock).toBeNull();
  });

  it("answering the unlock card unlocks the vault, stores nothing and wakes the waiting run", async () => {
    const { issue, agentId, vaultId } = await seed();
    await parkedRun({ companyId: issue.companyId, agentId, issueId: issue.id, vaultId });
    await parkedRun({ companyId: issue.companyId, agentId, issueId: issue.id, vaultId });
    const cardId = (await postVaultUnlockCard(db, { companyId: issue.companyId, issueId: issue.id, providerConfigId: vaultId }))!;

    const answered = await secretRequestService(db).fulfil(issue, cardId, { value: PASSWORD, scope: { kind: "requester" } }, { userId: "local-board" });

    expect(answered).toMatchObject({ status: "answered", result: { outcome: "unlocked", secretId: null } });
    expect(vault.state.unlocked).toBe(true);
    expect(await db.select().from(companySecrets)).toEqual([]);
    expect(wakeups).toEqual([expect.objectContaining({ agentId, reason: "vault_unlocked", payload: expect.objectContaining({ issueId: issue.id }) })]);
    const stored = JSON.stringify([
      await db.select().from(issueThreadInteractions),
      await db.select().from(issueComments),
      await db.select().from(activityLog),
      await db.select().from(companySecretProviderConfigs),
      answered,
    ]);
    expect(stored).not.toContain(PASSWORD);
  });

  it("a wrong password leaves the vault sealed and the card pending", async () => {
    const { issue, vaultId } = await seed();
    const cardId = (await postVaultUnlockCard(db, { companyId: issue.companyId, issueId: issue.id, providerConfigId: vaultId }))!;
    await expect(secretRequestService(db).fulfil(issue, cardId, { value: "wrong", scope: { kind: "requester" } }, { userId: "local-board" }))
      .rejects.toMatchObject({ status: 403 });
    expect(vault.state.unlocked).toBe(false);
    const [card] = await db.select().from(issueThreadInteractions);
    expect(card!.status).toBe("pending");
  });

  it("vault actions save the provider's config patch and refuse another company's vault", async () => {
    const { issue, vaultId } = await seed();
    const outcome = await runVaultAction(db, { companyId: issue.companyId, providerConfigId: vaultId, action: "credentials", input: {}, actorUserId: "u" });
    expect(outcome.result).toEqual({ saved: true });
    const [row] = await db.select().from(companySecretProviderConfigs);
    expect(row!.config).toMatchObject({ clientIdSecretId: "00000000-0000-4000-8000-000000000001" });
    await expect(runVaultAction(db, { companyId: randomUUID(), providerConfigId: vaultId, action: "credentials", input: {}, actorUserId: "u" }))
      .rejects.toMatchObject({ status: 404 });
    await expect(runVaultAction(db, { companyId: issue.companyId, providerConfigId: vaultId, action: "../x", input: {}, actorUserId: "u" }))
      .rejects.toMatchObject({ status: 422 });
  });

  it("a secret request lands in the company's default plugin vault", async () => {
    const { issue, agentId, vaultId } = await seed();
    vault.state.unlocked = true;
    expect(await secretService(db).companyDefaultVault(issue.companyId)).toEqual({ provider: PROVIDER, providerConfigId: vaultId });
    const card = await issueThreadInteractionService(db).create(issue, {
      kind: "request_secret",
      continuationPolicy: "wake_assignee",
      payload: { name: "openai/api-key", description: null, justification: "embeddings", suggestedScope: { kind: "requester" } },
    } as never, { agentId });
    const answered = await secretRequestService(db).fulfil(issue, card.id, { value: VALUE, scope: { kind: "requester" } }, { userId: "local-board" });
    const [secret] = await db.select().from(companySecrets);
    expect(secret).toMatchObject({ id: answered.result!.secretId, provider: PROVIDER, providerConfigId: vaultId });
    expect([...vault.state.items.values()]).toEqual([VALUE]);
  });

  it("without a running plugin vault, the default stays local", async () => {
    const { issue } = await seed();
    unprovide?.();
    unprovide = null;
    expect(await secretService(db).companyDefaultVault(issue.companyId)).toBeNull();
  });

  it("secrets migrate: a dry run writes nothing, then each secret keeps its id and bindings and moves into the vault", async () => {
    const { issue, agentId, vaultId } = await seed();
    vault.state.unlocked = true;
    const svc = secretService(db);
    const moving = await svc.create(issue.companyId, { name: "OPENAI_API_KEY", provider: "local_encrypted", value: VALUE } as never);
    const credential = await svc.create(issue.companyId, { name: "VAULT_CLIENT_ID", provider: "local_encrypted", value: "client-id" } as never);
    const pinned = await svc.create(issue.companyId, { name: "PINNED", provider: "local_encrypted", value: "v1" } as never);
    await svc.rotate(pinned.id, { value: "v2" });
    await db.update(companySecretProviderConfigs).set({ config: { clientIdSecretId: credential.id } });
    await db.insert(companySecretBindings).values([
      { companyId: issue.companyId, secretId: moving.id, targetType: "agent", targetId: agentId, configPath: "env.OPENAI_API_KEY", versionSelector: "1" },
      { companyId: issue.companyId, secretId: pinned.id, targetType: "agent", targetId: agentId, configPath: "env.PINNED", versionSelector: "1" },
    ]);

    const dry = await migrateLocalSecretsToVault(db, { companyId: issue.companyId, vaultId, dryRun: true, actorUserId: "u" });
    expect(dry.migrated.map((secret) => secret.name)).toEqual(["OPENAI_API_KEY"]);
    expect(dry.skipped).toEqual(expect.arrayContaining([
      { id: credential.id, name: "VAULT_CLIENT_ID", reason: "vault_credential" },
      { id: pinned.id, name: "PINNED", reason: "pinned_binding" },
    ]));
    expect(vault.state.items.size).toBe(0);
    expect((await svc.getById(moving.id))!.provider).toBe("local_encrypted");

    const done = await migrateLocalSecretsToVault(db, { companyId: issue.companyId, vaultId, dryRun: false, actorUserId: "u" });
    expect(done.migrated).toEqual([{ id: moving.id, name: "OPENAI_API_KEY", version: 2 }]);
    expect(done.failed).toEqual([]);
    expect(await svc.getById(moving.id)).toMatchObject({ provider: PROVIDER, providerConfigId: vaultId, latestVersion: 2 });
    expect(await svc.resolveSecretValue(issue.companyId, moving.id, "latest")).toBe(VALUE);
    const versions = await db.select().from(companySecretVersions).where(eq(companySecretVersions.secretId, moving.id));
    expect(versions.map((version) => [version.version, version.status]).sort()).toEqual([[1, "previous"], [2, "current"]]);
    const [binding] = await db.select().from(companySecretBindings).where(eq(companySecretBindings.secretId, moving.id));
    expect(binding!.versionSelector).toBe("2");
    expect((await svc.getById(credential.id))!.provider).toBe("local_encrypted");
    expect(JSON.stringify([done, await db.select().from(activityLog)])).not.toContain(VALUE);

    const again = await migrateLocalSecretsToVault(db, { companyId: issue.companyId, vaultId, dryRun: false, actorUserId: "u" });
    expect(again.migrated).toEqual([]);
  });

  it("secrets migrate refuses a built-in vault and another company's vault", async () => {
    const { issue, vaultId } = await seed();
    await expect(migrateLocalSecretsToVault(db, { companyId: randomUUID(), vaultId, dryRun: true, actorUserId: "u" }))
      .rejects.toMatchObject({ status: 404 });
    const localId = randomUUID();
    await db.insert(companySecretProviderConfigs).values({ id: localId, companyId: issue.companyId, provider: "local_encrypted", displayName: "Local", config: {} });
    await expect(migrateLocalSecretsToVault(db, { companyId: issue.companyId, vaultId: localId, dryRun: true, actorUserId: "u" }))
      .rejects.toMatchObject({ status: 422 });
  });
});
