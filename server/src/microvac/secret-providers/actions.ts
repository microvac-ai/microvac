import type { Db } from "@paperclipai/db";
import type { SecretProvider } from "@paperclipai/shared";
import { notFound, unprocessable } from "../../errors.js";
import { getSecretProvider } from "../../secrets/provider-registry.js";
import { secretService } from "../../services/secrets.js";
import { secretProviderPluginHost } from "./host.js";

const ACTION_RE = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * Runs a provider-specific vault action (ADR 0023): credentials, unlock,
 * lock. The caller has checked board access to `companyId`. Saves the
 * provider's config patch and wakes the runs a successful unlock frees.
 * Returns only what the provider marked safe for the browser.
 */
export async function runVaultAction(db: Db, input: {
  companyId: string;
  providerConfigId: string;
  action: string;
  input: Record<string, unknown>;
  actorUserId: string | null;
}): Promise<{ provider: SecretProvider; result: Record<string, unknown>; woken: number }> {
  if (!ACTION_RE.test(input.action)) throw unprocessable("Invalid vault action");
  const svc = secretService(db);
  const vault = await svc.getProviderConfigById(input.providerConfigId);
  if (!vault || vault.companyId !== input.companyId) throw notFound("Provider vault not found");
  const provider = getSecretProvider(vault.provider as SecretProvider);
  if (!provider.runAction) throw unprocessable("This provider has no vault actions");
  const outcome = await provider.runAction({
    action: input.action,
    input: input.input,
    providerConfig: {
      id: vault.id,
      companyId: vault.companyId,
      provider: vault.provider as SecretProvider,
      status: vault.status,
      config: vault.config ?? {},
    },
    actor: { userId: input.actorUserId },
  });
  if (outcome.configPatch && Object.keys(outcome.configPatch).length > 0) {
    await svc.updateProviderConfig(vault.id, { config: { ...(vault.config ?? {}), ...outcome.configPatch } });
  }
  const woken = outcome.unlocked
    ? await secretProviderPluginHost.vaultUnlocked({ companyId: vault.companyId, providerConfigId: vault.id })
    : 0;
  return { provider: vault.provider as SecretProvider, result: outcome.result, woken };
}
