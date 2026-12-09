import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  applyPendingMigrations,
  companies,
  companySecretBindings,
  companySecrets,
  createDb,
  microvacSecretScopes,
} from "@paperclipai/db";
import {
  EMBEDDED_POSTGRES_TEST_TIMEOUT_MS,
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { secretService } from "../../services/secrets.js";
import { migrateSecretScopeEnvKeys } from "./migrate-scope-env-keys.js";

const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_INTERACTIONS_TEST_DATABASE_URL");
const support = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("migrate secret scope env keys (MON-1315)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const keyDir = path.join(os.tmpdir(), `microvac-scope-env-key-migration-${randomUUID()}`);

  beforeAll(async () => {
    mkdirSync(keyDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(keyDir, "master.key");
    if (externalUrl) await applyPendingMigrations(externalUrl);
    else tempDb = await startEmbeddedPostgresTestDatabase("microvac-scope-env-key-migration-");
    db = createDb(externalUrl ?? tempDb!.connectionString);
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await db.delete(microvacSecretScopes);
    await db.delete(companySecretBindings);
    await db.delete(companySecrets);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(keyDir, { recursive: true, force: true });
  });

  async function seedLegacyScope(companyId: string, name: string, lowercaseEnvKey: string) {
    const created = await secretService(db).create(
      companyId,
      { name, key: lowercaseEnvKey, provider: "local_encrypted", value: "«redacted»", description: null },
      { userId: "local-board", agentId: null },
    );
    await db.insert(microvacSecretScopes).values({
      secretId: created.id, companyId, scope: "all", envKey: lowercaseEnvKey, agentIds: [],
    });
    await db.insert(companySecretBindings).values({
      companyId, secretId: created.id, targetType: "agent", targetId: randomUUID(),
      configPath: `env.${lowercaseEnvKey}`, label: "microvac-secret-scope",
    });
    return created.id;
  }

  it("dry run reports lowercase scopes without changing them", async () => {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "MON", issuePrefix: "MONX", requireBoardApprovalForNewAgents: false });
    const secretId = await seedLegacyScope(companyId, "OVH_CONSUMER_KEY", "ovh_consumer_key");

    const result = await migrateSecretScopeEnvKeys(db, { apply: false });
    expect(result.renames).toEqual([{ secretId, from: "ovh_consumer_key", to: "OVH_CONSUMER_KEY", bindings: 1 }]);

    const [scope] = await db.select().from(microvacSecretScopes).where(eq(microvacSecretScopes.secretId, secretId));
    expect(scope.envKey).toBe("ovh_consumer_key");
  });

  it("renames the scope and its binding to the UPPER_SNAKE envKey", async () => {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "MON", issuePrefix: "MONY", requireBoardApprovalForNewAgents: false });
    const secretId = await seedLegacyScope(companyId, "OVH_CONSUMER_KEY", "ovh_consumer_key");

    const result = await migrateSecretScopeEnvKeys(db, { apply: true });
    expect(result.renames).toEqual([{ secretId, from: "ovh_consumer_key", to: "OVH_CONSUMER_KEY", bindings: 1 }]);

    const [scope] = await db.select().from(microvacSecretScopes).where(eq(microvacSecretScopes.secretId, secretId));
    expect(scope.envKey).toBe("OVH_CONSUMER_KEY");
    const bindings = await db.select().from(companySecretBindings).where(eq(companySecretBindings.secretId, secretId));
    expect(bindings.map((row) => row.configPath)).toEqual(["env.OVH_CONSUMER_KEY"]);
  });

  it("leaves an already-conventional scope untouched", async () => {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "MON", issuePrefix: "MONZ", requireBoardApprovalForNewAgents: false });
    const secretId = await seedLegacyScope(companyId, "OPENAI_API_KEY", "OPENAI_API_KEY");

    const result = await migrateSecretScopeEnvKeys(db, { apply: true });
    expect(result.renames).toEqual([]);
    const [scope] = await db.select().from(microvacSecretScopes).where(eq(microvacSecretScopes.secretId, secretId));
    expect(scope.envKey).toBe("OPENAI_API_KEY");
  });
});
