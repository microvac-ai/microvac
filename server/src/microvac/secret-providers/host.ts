import path from "node:path";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companySecrets, heartbeatRuns, issues } from "@paperclipai/db";
import { resolvePaperclipInstanceRoot } from "../../home-paths.js";
import { notFound, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { secretService } from "../../services/secrets.js";

/**
 * What a plugin-provided secret provider (ADR 0023) may ask of the server.
 * Credentials are ordinary company secrets in `local_encrypted`, referenced
 * by id from the vault config; their values never leave this module except to
 * the provider that asked.
 */
export interface SecretProviderPluginHost {
  /** Private data directory for `providerId` under the instance home. */
  dataDir(providerId: string): string;
  /** Value of a company `local_encrypted` secret holding a provider credential. */
  readCredential(input: { companyId: string; secretId: string }): Promise<string>;
  /**
   * Stores a provider credential as a company `local_encrypted` secret:
   * rotates `secretId` (or the secret named `name`) when it exists, otherwise
   * creates it. Returns the secret id the vault config should reference.
   */
  writeCredential(input: {
    companyId: string;
    secretId?: string | null;
    name: string;
    description?: string | null;
    value: string;
    actorUserId: string | null;
  }): Promise<string>;
  /** Wakes the runs that waited on this vault while it was sealed. Returns how many were woken. */
  vaultUnlocked(input: { companyId: string; providerConfigId: string }): Promise<number>;
}

type Wakeup = (agentId: string, options: {
  source: "automation";
  triggerDetail: "system";
  reason: string;
  payload: Record<string, unknown>;
  contextSnapshot: Record<string, unknown>;
  idempotencyKey: string;
  requestedByActorType: "system";
  requestedByActorId: null;
}) => Promise<unknown>;

interface Attached {
  db: Db;
  wakeup: Wakeup;
}

let attached: Attached | null = null;

/** Gives the host its database and wake-up function; called when the routes mount. */
export function attachSecretProvidersDatabase(db: Db, deps: { wakeup: Wakeup }): void {
  attached = { db, wakeup: deps.wakeup };
}

/** Test seam: forget the attached database. */
export function detachSecretProvidersDatabase(): void {
  attached = null;
}

function requireAttached(): Attached {
  if (!attached) throw new Error("Secret provider host is not attached to the database yet");
  return attached;
}

const CREDENTIAL_READ = { consumerType: "system", consumerId: "secret-provider-credential", actorType: "system" } as const;
/** Sealed runs older than this are not woken: the issue has moved on. */
const SEALED_RUN_WAKE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const lastUnlockAt = new Map<string, Date>();

async function credentialSecret(db: Db, companyId: string, secretId: string) {
  const [secret] = await db
    .select({ id: companySecrets.id, companyId: companySecrets.companyId, provider: companySecrets.provider })
    .from(companySecrets)
    .where(and(eq(companySecrets.id, secretId), eq(companySecrets.companyId, companyId)));
  if (!secret) throw notFound("Credential secret not found");
  if (secret.provider !== "local_encrypted") throw unprocessable("Provider credentials must be local_encrypted secrets");
  return secret;
}

export const secretProviderPluginHost: SecretProviderPluginHost = {
  dataDir(providerId) {
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(providerId)) throw new Error(`Invalid secret provider id: ${providerId}`);
    return path.join(resolvePaperclipInstanceRoot(), "secret-providers", providerId);
  },

  async readCredential({ companyId, secretId }) {
    const { db } = requireAttached();
    await credentialSecret(db, companyId, secretId);
    return secretService(db).resolveSecretValue(companyId, secretId, "latest", { accessContext: CREDENTIAL_READ });
  },

  async writeCredential(input) {
    const { db } = requireAttached();
    const svc = secretService(db);
    const actor = { userId: input.actorUserId };
    const existingId = input.secretId
      ? (await credentialSecret(db, input.companyId, input.secretId)).id
      : (await svc.getByName(input.companyId, input.name))?.id ?? null;
    if (existingId) {
      await credentialSecret(db, input.companyId, existingId);
      await svc.rotate(existingId, { value: input.value }, actor);
      return existingId;
    }
    const created = await svc.create(
      input.companyId,
      { name: input.name, provider: "local_encrypted", value: input.value, description: input.description ?? null },
      actor,
    );
    return created.id;
  },

  async vaultUnlocked({ companyId, providerConfigId }) {
    const { db, wakeup } = requireAttached();
    const now = new Date();
    const since = lastUnlockAt.get(providerConfigId) ?? new Date(now.getTime() - SEALED_RUN_WAKE_WINDOW_MS);
    lastUnlockAt.set(providerConfigId, now);
    const runs = await db
      .select({ id: heartbeatRuns.id, agentId: heartbeatRuns.agentId, resultJson: heartbeatRuns.resultJson })
      .from(heartbeatRuns)
      .where(and(
        eq(heartbeatRuns.companyId, companyId),
        eq(heartbeatRuns.errorCode, "configuration_incomplete"),
        gt(heartbeatRuns.createdAt, since),
        sql`${heartbeatRuns.resultJson}->'configurationIncomplete'->>'reason' = 'vault_sealed'`,
        sql`${heartbeatRuns.resultJson}->'configurationIncomplete'->>'providerConfigId' = ${providerConfigId}`,
      ))
      .orderBy(desc(heartbeatRuns.createdAt));
    const seen = new Set<string>();
    let woken = 0;
    for (const run of runs) {
      const issueId = sealedRunIssueId(run.resultJson);
      const key = `${run.agentId}:${issueId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (issueId) {
        const [issue] = await db
          .select({ status: issues.status, assigneeAgentId: issues.assigneeAgentId })
          .from(issues)
          .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)));
        if (!issue || issue.assigneeAgentId !== run.agentId || issue.status === "done" || issue.status === "cancelled") continue;
      }
      const context = { issueId, taskId: issueId, wakeReason: "vault_unlocked", providerConfigId };
      try {
        await wakeup(run.agentId, {
          source: "automation",
          triggerDetail: "system",
          reason: "vault_unlocked",
          payload: context,
          contextSnapshot: context,
          idempotencyKey: `vault-unlocked:${providerConfigId}:${run.id}`,
          requestedByActorType: "system",
          requestedByActorId: null,
        });
        woken += 1;
      } catch (error) {
        logger.warn({ err: error, runId: run.id }, "failed to wake a run that waited on a sealed vault");
      }
    }
    return woken;
  },
};

function sealedRunIssueId(resultJson: unknown): string | null {
  const record = resultJson && typeof resultJson === "object" ? (resultJson as Record<string, unknown>) : {};
  const detail = record.configurationIncomplete && typeof record.configurationIncomplete === "object"
    ? (record.configurationIncomplete as Record<string, unknown>)
    : {};
  return typeof detail.issueId === "string" ? detail.issueId : null;
}
