import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companySecretBindings, companySecrets, microvacSecretScopes } from "@paperclipai/db";
import { secretRequestEnvKey } from "@paperclipai/shared";

export type MigrateSecretScopeEnvKeysResult = {
  renames: { secretId: string; from: string; to: string; bindings: number }[];
};

/**
 * MON-1315: `setScope` used to default a scope's `envKey` to the secret's
 * lowercase `key` slug instead of `secretRequestEnvKey(secret.name)`. This
 * one-off data fix renames every scope whose `envKey` still has lowercase
 * characters to the conventional UPPER_SNAKE name, and renames the matching
 * `env.<old>` bindings this module owns (`label: "microvac-secret-scope"`)
 * to `env.<new>`. It never reads or logs a secret value — only names and
 * env-variable keys, which are not secret material. `apply: false` (the
 * default) only reports what would change.
 */
export async function migrateSecretScopeEnvKeys(db: Db, { apply = false } = {}): Promise<MigrateSecretScopeEnvKeysResult> {
  const scopes = await db
    .select({ secretId: microvacSecretScopes.secretId, envKey: microvacSecretScopes.envKey, name: companySecrets.name })
    .from(microvacSecretScopes)
    .innerJoin(companySecrets, eq(companySecrets.id, microvacSecretScopes.secretId));

  const renames: MigrateSecretScopeEnvKeysResult["renames"] = [];

  for (const scope of scopes) {
    if (scope.envKey === scope.envKey.toUpperCase()) continue; // already conventional
    const nextEnvKey = secretRequestEnvKey(scope.name);
    if (nextEnvKey === scope.envKey) continue;

    const bindings = await db.select({ id: companySecretBindings.id })
      .from(companySecretBindings)
      .where(and(
        eq(companySecretBindings.secretId, scope.secretId),
        eq(companySecretBindings.label, "microvac-secret-scope"),
        eq(companySecretBindings.configPath, `env.${scope.envKey}`),
      ));

    if (apply) {
      await db.update(microvacSecretScopes).set({ envKey: nextEnvKey, updatedAt: new Date() })
        .where(eq(microvacSecretScopes.secretId, scope.secretId));
      for (const binding of bindings) {
        await db.update(companySecretBindings).set({ configPath: `env.${nextEnvKey}`, updatedAt: new Date() })
          .where(eq(companySecretBindings.id, binding.id));
      }
    }

    renames.push({ secretId: scope.secretId, from: scope.envKey, to: nextEnvKey, bindings: bindings.length });
  }

  return { renames };
}
