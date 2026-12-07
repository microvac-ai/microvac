import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companySecretProviderConfigs, issueThreadInteractions } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../../services/activity-log.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import type { SealedVaultNotice } from "./sealed-notice.js";

/** System actor that posts vault unlock cards. */
export const SECRET_PROVIDER_ACTOR_ID = "microvac-secret-providers";

/**
 * Asks a human to unlock a sealed vault (ADR 0023): a `request_secret` card
 * (ADR 0019) whose masked value is the unlock password. One pending card per
 * vault and issue. The card never names an agent as requester, so its value
 * can only reach the vault's `unlock` action.
 */
export async function postVaultUnlockCard(db: Db, input: {
  companyId: string;
  issueId: string;
  providerConfigId: string;
}): Promise<string | null> {
  const [vault] = await db
    .select({ id: companySecretProviderConfigs.id, provider: companySecretProviderConfigs.provider, displayName: companySecretProviderConfigs.displayName })
    .from(companySecretProviderConfigs)
    .where(and(eq(companySecretProviderConfigs.id, input.providerConfigId), eq(companySecretProviderConfigs.companyId, input.companyId)));
  if (!vault) return null;
  const [pending] = await db
    .select({ id: issueThreadInteractions.id })
    .from(issueThreadInteractions)
    .where(and(
      eq(issueThreadInteractions.issueId, input.issueId),
      eq(issueThreadInteractions.kind, "request_secret"),
      eq(issueThreadInteractions.status, "pending"),
      sql`${issueThreadInteractions.payload}->'vaultUnlock'->>'providerConfigId' = ${vault.id}`,
    ))
    .limit(1);
  if (pending) return pending.id;
  const interaction = await issueThreadInteractionService(db).create(
    { id: input.issueId, companyId: input.companyId },
    {
      kind: "request_secret",
      idempotencyKey: `vault-unlock:${vault.id}:${input.issueId}:${Date.now()}`,
      continuationPolicy: "wake_assignee",
      title: `Unlock the vault "${vault.displayName}"`,
      payload: {
        name: "vault/unlock",
        envKey: "VAULT_UNLOCK",
        description: null,
        justification: `A run needs a secret from the vault "${vault.displayName}", which is sealed since the server restarted. Type the vault's master password to unlock it; it stays in server memory only and the waiting runs resume.`,
        suggestedScope: { kind: "requester" },
        vaultUnlock: { providerConfigId: vault.id, provider: vault.provider, vaultName: vault.displayName },
      },
    } as Parameters<ReturnType<typeof issueThreadInteractionService>["create"]>[1],
    { systemId: SECRET_PROVIDER_ACTOR_ID },
    {
      async afterInsertInTransaction(tx, row) {
        await logActivity(tx, {
          companyId: row.companyId,
          actorType: "system",
          actorId: SECRET_PROVIDER_ACTOR_ID,
          action: "issue.thread_interaction_created",
          entityType: "issue",
          entityId: row.issueId,
          details: { interactionId: row.id, interactionKind: row.kind, interactionStatus: row.status, providerConfigId: vault.id },
        });
      },
    },
  );
  return interaction.id;
}

/**
 * Notifier for `sealed-notice.ts`: posts an unlock card on the parked run's
 * issue. Never throws: the run is parked whether or not the card is posted.
 */
export function sealedVaultNotifier(db: Db) {
  return (input: SealedVaultNotice): void => {
    if (!input.issueId || !input.providerConfigId) return;
    void postVaultUnlockCard(db, { companyId: input.companyId, issueId: input.issueId, providerConfigId: input.providerConfigId })
      .catch((error) => logger.warn({ err: error, issueId: input.issueId }, "failed to post a vault unlock card"));
  };
}
