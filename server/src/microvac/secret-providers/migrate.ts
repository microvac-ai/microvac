import type { Db } from "@paperclipai/db";
import { companySecretBindings, companySecretProviderConfigs, companySecrets, companySecretVersions } from "@paperclipai/db";
import { isBuiltinSecretProvider, type SecretProvider } from "@paperclipai/shared";
import { and, eq, isNull, ne } from "drizzle-orm";
import { notFound, unprocessable } from "../../errors.js";
import { getSecretProvider } from "../../secrets/provider-registry.js";
import type { SecretProviderVaultRuntimeConfig } from "../../secrets/types.js";
import { logActivity } from "../../services/activity-log.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MigrationSkipReason =
  | "vault_credential"
  | "pinned_binding"
  | "system_secret"
  | "owned_secret";

export interface SecretMigrationReport {
  vaultId: string;
  provider: SecretProvider;
  dryRun: boolean;
  /** Secrets moved (or, on a dry run, that would move). Names and ids only. */
  migrated: Array<{ id: string; name: string; version: number }>;
  skipped: Array<{ id: string; name: string; reason: MigrationSkipReason }>;
  failed: Array<{ id: string; name: string; error: string }>;
}

/**
 * Moves a company's `local_encrypted` managed secrets into a plugin vault
 * (ADR 0023). Each secret keeps its id, so every binding follows it; the
 * value becomes a new current version in the vault and the old local
 * versions stay as `previous` until an explicit purge. Skips the vault's own
 * credentials (moving them would lock the vault out), secrets a binding pins
 * to an old version, system secrets and personal (owned) secrets.
 */
export async function migrateLocalSecretsToVault(db: Db, input: {
  companyId: string;
  vaultId: string;
  dryRun: boolean;
  actorUserId: string | null;
}): Promise<SecretMigrationReport> {
  const vault = await db
    .select()
    .from(companySecretProviderConfigs)
    .where(and(eq(companySecretProviderConfigs.id, input.vaultId), eq(companySecretProviderConfigs.companyId, input.companyId)))
    .then((rows) => rows[0] ?? null);
  if (!vault) throw notFound("Vault not found");
  if (isBuiltinSecretProvider(vault.provider)) {
    throw unprocessable("Secrets migrate only into a plugin-provided vault");
  }
  if (vault.status === "disabled" || vault.status === "coming_soon") throw unprocessable("Vault is not usable");
  const target = getSecretProvider(vault.provider as SecretProvider);
  const local = getSecretProvider("local_encrypted");
  const runtime: SecretProviderVaultRuntimeConfig = {
    id: vault.id,
    companyId: vault.companyId,
    provider: vault.provider as SecretProvider,
    status: vault.status,
    config: vault.config ?? {},
  };

  const credentialIds = await vaultCredentialIds(db, input.companyId);
  const candidates = await db
    .select()
    .from(companySecrets)
    .where(and(
      eq(companySecrets.companyId, input.companyId),
      eq(companySecrets.provider, "local_encrypted"),
      eq(companySecrets.status, "active"),
      eq(companySecrets.managedMode, "paperclip_managed"),
      isNull(companySecrets.deletedAt),
    ))
    .orderBy(companySecrets.name);

  const report: SecretMigrationReport = {
    vaultId: vault.id,
    provider: vault.provider as SecretProvider,
    dryRun: input.dryRun,
    migrated: [],
    skipped: [],
    failed: [],
  };

  for (const secret of candidates) {
    const entry = { id: secret.id, name: secret.name };
    const reason = await skipReason(db, secret, credentialIds);
    if (reason) {
      report.skipped.push({ ...entry, reason });
      continue;
    }
    const nextVersion = secret.latestVersion + 1;
    if (input.dryRun) {
      report.migrated.push({ ...entry, version: nextVersion });
      continue;
    }
    try {
      const current = await db
        .select()
        .from(companySecretVersions)
        .where(and(eq(companySecretVersions.secretId, secret.id), eq(companySecretVersions.version, secret.latestVersion)))
        .then((rows) => rows[0] ?? null);
      if (!current) throw new Error("Latest version not found");
      const value = await local.resolveVersion({
        material: current.material,
        externalRef: secret.externalRef,
        providerVersionRef: current.providerVersionRef,
        context: { companyId: secret.companyId, secretId: secret.id, secretKey: secret.key, version: current.version },
      });
      const prepared = await target.createSecret({
        value,
        externalRef: null,
        providerConfig: runtime,
        context: { companyId: secret.companyId, secretKey: secret.key, secretName: secret.name, version: nextVersion },
      });
      await db.transaction(async (tx) => {
        const moved = await tx
          .update(companySecrets)
          .set({
            provider: vault.provider,
            providerConfigId: vault.id,
            externalRef: prepared.externalRef,
            latestVersion: nextVersion,
            updatedAt: new Date(),
          })
          .where(and(
            eq(companySecrets.id, secret.id),
            eq(companySecrets.provider, "local_encrypted"),
            eq(companySecrets.latestVersion, secret.latestVersion),
          ))
          .returning({ id: companySecrets.id });
        if (moved.length === 0) throw new Error("Secret changed during the migration");
        await tx
          .update(companySecretVersions)
          .set({ status: "previous" })
          .where(and(eq(companySecretVersions.secretId, secret.id), ne(companySecretVersions.status, "revoked")));
        await tx.insert(companySecretVersions).values({
          secretId: secret.id,
          version: nextVersion,
          material: prepared.material,
          valueSha256: prepared.valueSha256,
          fingerprintSha256: prepared.fingerprintSha256 ?? prepared.valueSha256,
          providerVersionRef: prepared.providerVersionRef ?? null,
          status: "current",
          createdByUserId: input.actorUserId,
        });
        // A binding pinned to the version that just moved follows it.
        await tx
          .update(companySecretBindings)
          .set({ versionSelector: String(nextVersion) })
          .where(and(
            eq(companySecretBindings.secretId, secret.id),
            eq(companySecretBindings.versionSelector, String(secret.latestVersion)),
          ));
      });
      report.migrated.push({ ...entry, version: nextVersion });
    } catch (error) {
      report.failed.push({ ...entry, error: safeError(error) });
    }
  }

  await logActivity(db, {
    companyId: input.companyId,
    actorType: input.actorUserId ? "user" : "system",
    actorId: input.actorUserId ?? "microvac-secrets-migrate",
    action: input.dryRun ? "secrets.migrate_dry_run" : "secrets.migrate",
    entityType: "secret_provider_config",
    entityId: vault.id,
    details: {
      provider: vault.provider,
      migrated: report.migrated.map((secret) => secret.name),
      skipped: report.skipped.length,
      failed: report.failed.map((secret) => secret.name),
    },
  });
  return report;
}

/** Secret ids a vault config names: the vaults' own credentials. */
async function vaultCredentialIds(db: Db, companyId: string) {
  const configs = await db
    .select({ config: companySecretProviderConfigs.config })
    .from(companySecretProviderConfigs)
    .where(eq(companySecretProviderConfigs.companyId, companyId));
  const ids = new Set<string>();
  for (const { config } of configs) {
    for (const value of Object.values(config ?? {})) {
      if (typeof value === "string" && UUID_RE.test(value)) ids.add(value.toLowerCase());
    }
  }
  return ids;
}

async function skipReason(
  db: Db,
  secret: typeof companySecrets.$inferSelect,
  credentialIds: Set<string>,
): Promise<MigrationSkipReason | null> {
  if (credentialIds.has(secret.id.toLowerCase())) return "vault_credential";
  if (secret.systemPurpose || secret.ownerPluginId) return "system_secret";
  if (secret.scope !== "company" || secret.ownerUserId || secret.userSecretDefinitionId) return "owned_secret";
  const bindings = await db
    .select({ versionSelector: companySecretBindings.versionSelector })
    .from(companySecretBindings)
    .where(eq(companySecretBindings.secretId, secret.id));
  const pinnedOld = bindings.some(
    (binding) => binding.versionSelector !== "latest" && binding.versionSelector !== String(secret.latestVersion),
  );
  return pinnedOld ? "pinned_binding" : null;
}

function safeError(error: unknown) {
  // Provider errors never carry values; keep the text short anyway.
  const text = error instanceof Error ? error.message : "Migration failed";
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
