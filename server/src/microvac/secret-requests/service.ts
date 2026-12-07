import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  companySecretBindings,
  companySecrets,
  issueThreadInteractions,
  issues,
  microvacSecretScopes,
} from "@paperclipai/db";
import {
  SECRET_REQUEST_EXPIRY_MS,
  secretRequestEnvKey,
  type FulfilSecretRequest,
  type SecretAgentScope,
  type SecretRequestInteraction,
  type SecretRequestResult,
  type SecretRequestScope,
  type SecretRequestVaultUnlock,
  type UpdateSecretAgentScope,
} from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../../errors.js";
import { logActivity } from "../../services/activity-log.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { secretService } from "../../services/secrets.js";
import { runVaultAction } from "../secret-providers/actions.js";

/**
 * Secret requests (ADR 0019). The human's value goes from the fulfil route
 * straight to `secretService.create`; this module only ever returns ids, the
 * scope and the outcome. The scope is stored in `microvac_secret_scopes` and
 * applied as agent env bindings (`company_secret_bindings`, `env.<envKey>`):
 * eagerly when it is set, and for every run through `withSecretScopeEnv` so
 * `all` reaches agents hired after the secret.
 */

type ScopeRow = typeof microvacSecretScopes.$inferSelect;
type Actor = { userId: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function isBlank(value: unknown) {
  return value === undefined || value === null || value === "";
}

function secretRef(secretId: string) {
  return { type: "secret_ref", secretId, version: "latest" } as const;
}

/** The agent's own config wins: a variable it already sets to something else is a conflict. */
function ownBindingConflicts(adapterConfig: unknown, envKey: string, secretId: string) {
  const existing = asRecord(asRecord(adapterConfig).env)[envKey];
  if (isBlank(existing)) return false;
  const ref = asRecord(existing);
  return !(ref.type === "secret_ref" && ref.secretId === secretId);
}

function rowReaches(row: ScopeRow, agentId: string) {
  if (row.scope === "all") return true;
  if (row.scope === "agents") return row.agentIds.includes(agentId);
  return row.requesterAgentId === agentId;
}

export function secretRequestService(db: Db) {
  async function companyAgents(tx: Db, companyId: string, agentIds?: string[]) {
    if (agentIds && agentIds.length === 0) return [];
    return tx.select({ id: agents.id, adapterConfig: agents.adapterConfig }).from(agents).where(and(
      eq(agents.companyId, companyId),
      ne(agents.status, "terminated"),
      ...(agentIds ? [inArray(agents.id, agentIds)] : []),
    ));
  }

  async function targetAgents(tx: Db, companyId: string, row: Pick<ScopeRow, "scope" | "agentIds" | "requesterAgentId">) {
    if (row.scope === "all") return companyAgents(tx, companyId);
    if (row.scope === "agents") return companyAgents(tx, companyId, row.agentIds);
    return companyAgents(tx, companyId, row.requesterAgentId ? [row.requesterAgentId] : []);
  }

  async function ensureBinding(tx: Db, companyId: string, secretId: string, envKey: string, agentId: string) {
    await tx.insert(companySecretBindings).values({
      companyId,
      secretId,
      targetType: "agent",
      targetId: agentId,
      configPath: `env.${envKey}`,
      label: "microvac-secret-scope",
    }).onConflictDoNothing();
  }

  /** Binds the scope's agents and drops the scope's own bindings outside it. */
  async function applyScope(tx: Db, row: ScopeRow) {
    const targets = await targetAgents(tx, row.companyId, row);
    const boundAgentIds: string[] = [];
    const conflictAgentIds: string[] = [];
    for (const agent of targets) {
      if (ownBindingConflicts(agent.adapterConfig, row.envKey, row.secretId)) {
        conflictAgentIds.push(agent.id);
        continue;
      }
      await ensureBinding(tx, row.companyId, row.secretId, row.envKey, agent.id);
      boundAgentIds.push(agent.id);
    }
    // Bindings this module created that the scope no longer covers. A binding
    // the agent's own config holds is kept: it is not Microvac's.
    const stale = await tx.select({ id: companySecretBindings.id, targetId: companySecretBindings.targetId })
      .from(companySecretBindings).where(and(
        eq(companySecretBindings.companyId, row.companyId),
        eq(companySecretBindings.secretId, row.secretId),
        eq(companySecretBindings.targetType, "agent"),
        eq(companySecretBindings.label, "microvac-secret-scope"),
      ));
    const keep = new Set(boundAgentIds);
    const dropIds = stale.filter((binding) => !keep.has(binding.targetId)).map((binding) => binding.id);
    if (dropIds.length > 0) await tx.delete(companySecretBindings).where(inArray(companySecretBindings.id, dropIds));
    return { boundAgentIds, conflictAgentIds };
  }

  async function assertAgentsInCompany(tx: Db, companyId: string, scope: SecretRequestScope) {
    if (scope.kind !== "agents") return;
    const found = await companyAgents(tx, companyId, scope.agentIds);
    if (found.length !== new Set(scope.agentIds).size) throw unprocessable("Every scoped agent must be an active agent of this company");
  }

  async function upsertScope(tx: Db, input: {
    companyId: string;
    secretId: string;
    scope: SecretRequestScope;
    envKey: string;
    requesterAgentId: string | null;
  }) {
    if (input.scope.kind === "requester" && !input.requesterAgentId) {
      throw unprocessable("The requester scope needs the agent that asked for the secret");
    }
    await assertAgentsInCompany(tx, input.companyId, input.scope);
    const values = {
      companyId: input.companyId,
      scope: input.scope.kind,
      envKey: input.envKey,
      requesterAgentId: input.requesterAgentId,
      agentIds: input.scope.kind === "agents" ? [...new Set(input.scope.agentIds)] : [],
      updatedAt: new Date(),
    };
    const [row] = await tx.insert(microvacSecretScopes).values({ secretId: input.secretId, ...values })
      .onConflictDoUpdate({ target: microvacSecretScopes.secretId, set: values })
      .returning();
    return row!;
  }

  const interactions = () => issueThreadInteractionService(db);

  async function closeAs(
    issue: { id: string; companyId: string },
    interactionId: string,
    actor: Actor,
    status: "rejected" | "expired",
    reason: string | null,
    system = false,
  ) {
    return interactions().resolveSecretRequest(issue, interactionId, { userId: system ? null : actor.userId }, async () => ({
      status,
      result: {
        version: 1,
        outcome: status === "rejected" ? "refused" : "expired",
        reason,
        secretId: null,
        secretName: null,
        envKey: null,
        scope: null,
        boundAgentIds: [],
        conflictAgentIds: [],
      } satisfies SecretRequestResult,
    }), { system });
  }

  /**
   * Unlock card (ADR 0023): the value is the vault's unlock password. It goes
   * to the provider's `unlock` action and is never stored; no secret is
   * created. A wrong password throws and leaves the card pending.
   */
  async function unlockVault(
    issue: { id: string; companyId: string },
    cardId: string,
    vaultUnlock: SecretRequestVaultUnlock,
    password: string,
    actor: Actor,
  ) {
    const outcome = await runVaultAction(db, {
      companyId: issue.companyId,
      providerConfigId: vaultUnlock.providerConfigId,
      action: "unlock",
      input: { password },
      actorUserId: actor.userId,
    });
    await logActivity(db, {
      companyId: issue.companyId,
      actorType: "user",
      actorId: actor.userId,
      action: "secret_provider_config.action",
      entityType: "secret_provider_config",
      entityId: vaultUnlock.providerConfigId,
      details: { provider: outcome.provider, action: "unlock", secretRequestId: cardId, wokenRuns: outcome.woken },
    });
    return {
      status: "answered" as const,
      result: {
        version: 1,
        outcome: "unlocked",
        reason: null,
        secretId: null,
        secretName: null,
        envKey: null,
        scope: null,
        boundAgentIds: [],
        conflictAgentIds: [],
      } satisfies SecretRequestResult,
    };
  }

  return {
    /** Saves the human's value in the vault, applies the chosen scope and closes the card as set. */
    async fulfil(issue: { id: string; companyId: string }, interactionId: string, body: FulfilSecretRequest, actor: Actor) {
      return interactions().resolveSecretRequest(issue, interactionId, { userId: actor.userId }, async (tx, card) => {
        const { payload } = card;
        if (payload.vaultUnlock) return unlockVault(issue, card.id, payload.vaultUnlock, body.value, actor);
        // ADR 0023: the company's default plugin vault (Bitwarden) when one runs, else the local vault.
        const vault = await secretService(tx).companyDefaultVault(issue.companyId);
        const created = await secretService(tx).create(
          issue.companyId,
          {
            name: payload.name,
            key: payload.envKey,
            provider: vault?.provider ?? "local_encrypted",
            providerConfigId: vault?.providerConfigId ?? null,
            value: body.value,
            description: payload.description,
          },
          { userId: actor.userId, agentId: payload.requesterAgentId },
        );
        const row = await upsertScope(tx, {
          companyId: issue.companyId,
          secretId: created.id,
          scope: body.scope,
          envKey: payload.envKey,
          requesterAgentId: payload.requesterAgentId,
        });
        const applied = await applyScope(tx, row);
        await logActivity(tx, {
          companyId: issue.companyId,
          actorType: "user",
          actorId: actor.userId,
          action: "secret.created",
          entityType: "secret",
          entityId: created.id,
          agentId: payload.requesterAgentId,
          details: { name: created.name, provider: created.provider, secretRequestId: card.id, scope: body.scope.kind },
        });
        return {
          status: "answered" as const,
          result: {
            version: 1,
            outcome: "set",
            reason: null,
            secretId: created.id,
            secretName: created.name,
            envKey: payload.envKey,
            scope: body.scope,
            ...applied,
          } satisfies SecretRequestResult,
        };
      });
    },

    refuse(issue: { id: string; companyId: string }, interactionId: string, reason: string | null, actor: Actor) {
      return closeAs(issue, interactionId, actor, "rejected", reason);
    },

    /** Closes pending requests older than the proposal expiry; returns the closed cards. */
    async expireDue(now = new Date(), companyId?: string) {
      const cutoff = new Date(now.getTime() - SECRET_REQUEST_EXPIRY_MS);
      const due = await db.select({ id: issueThreadInteractions.id, issueId: issueThreadInteractions.issueId, companyId: issueThreadInteractions.companyId })
        .from(issueThreadInteractions).where(and(
          eq(issueThreadInteractions.kind, "request_secret"),
          eq(issueThreadInteractions.status, "pending"),
          lt(issueThreadInteractions.createdAt, cutoff),
          ...(companyId ? [eq(issueThreadInteractions.companyId, companyId)] : []),
        )).limit(200);
      const closed: SecretRequestInteraction[] = [];
      for (const card of due) {
        try {
          closed.push(await closeAs({ id: card.issueId, companyId: card.companyId }, card.id, { userId: "system" }, "expired", "Expired after 14 days", true));
        } catch {
          // Resolved meanwhile: nothing to expire.
        }
      }
      return closed;
    },

    /** Earliest expiry of the pending requests, per company. */
    async expiryDeadlines(companyId?: string) {
      const rows = await db.select({
        companyId: issueThreadInteractions.companyId,
        at: sql<string | Date>`min(${issueThreadInteractions.createdAt})`,
      }).from(issueThreadInteractions).where(and(
        eq(issueThreadInteractions.kind, "request_secret"),
        eq(issueThreadInteractions.status, "pending"),
        ...(companyId ? [eq(issueThreadInteractions.companyId, companyId)] : []),
      )).groupBy(issueThreadInteractions.companyId);
      return rows.map((row) => ({ companyId: row.companyId, dueAt: new Date(row.at).getTime() + SECRET_REQUEST_EXPIRY_MS }));
    },

    /** Scope of every company secret: Microvac's when it manages it, else the current agent bindings. */
    async listScopes(companyId: string): Promise<SecretAgentScope[]> {
      const secrets = await db.select({ id: companySecrets.id }).from(companySecrets).where(eq(companySecrets.companyId, companyId));
      const scopes = await db.select().from(microvacSecretScopes).where(eq(microvacSecretScopes.companyId, companyId));
      const bindings = await db.select({ secretId: companySecretBindings.secretId, targetId: companySecretBindings.targetId })
        .from(companySecretBindings).where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.targetType, "agent")));
      const byScope = new Map(scopes.map((row) => [row.secretId, row]));
      return secrets.map(({ id }) => {
        const row = byScope.get(id);
        const bound = [...new Set(bindings.filter((binding) => binding.secretId === id).map((binding) => binding.targetId))];
        if (!row) return { secretId: id, scope: null, envKey: null, agentIds: bound };
        const agentIds = row.scope === "agents" ? row.agentIds : row.scope === "requester" && row.requesterAgentId ? [row.requesterAgentId] : bound;
        return { secretId: id, scope: row.scope as SecretAgentScope["scope"], envKey: row.envKey, agentIds };
      });
    },

    /** The Secrets page changes who gets a secret. */
    async setScope(companyId: string, secretId: string, input: UpdateSecretAgentScope, actor: Actor) {
      return db.transaction(async (rawTx) => {
        const tx = rawTx as unknown as Db;
        const [secret] = await tx.select({ id: companySecrets.id, key: companySecrets.key, name: companySecrets.name })
          .from(companySecrets).where(and(eq(companySecrets.id, secretId), eq(companySecrets.companyId, companyId))).for("update");
        if (!secret) throw notFound("Secret not found");
        const [current] = await tx.select().from(microvacSecretScopes).where(eq(microvacSecretScopes.secretId, secretId));
        const envKey = input.envKey ?? current?.envKey ?? secretRequestEnvKey(secret.name);
        if (!envKey) throw unprocessable("envKey is required for a secret without a key");
        if (current && current.envKey !== envKey) {
          throw conflict("The environment variable of a scoped secret cannot change; create another secret");
        }
        const row = await upsertScope(tx, {
          companyId,
          secretId,
          scope: input.scope,
          envKey,
          requesterAgentId: current?.requesterAgentId ?? null,
        });
        const applied = await applyScope(tx, row);
        await logActivity(tx, {
          companyId,
          actorType: "user",
          actorId: actor.userId,
          action: "secret.scope_updated",
          entityType: "secret",
          entityId: secretId,
          details: { name: secret.name, scope: input.scope.kind, ...applied },
        });
        return { secretId, scope: row.scope as SecretAgentScope["scope"], envKey: row.envKey, agentIds: applied.boundAgentIds, conflictAgentIds: applied.conflictAgentIds };
      });
    },

    /**
     * Adds the env bindings of the secrets whose scope reaches the agent to a
     * run's adapter config, creating the binding row the vault checks. The
     * agent's own variables win. Low-trust runs get nothing extra.
     */
    async withScopeEnv(companyId: string, agentId: string, adapterConfig: Record<string, unknown>) {
      const rows = await db.select().from(microvacSecretScopes).where(eq(microvacSecretScopes.companyId, companyId));
      const reaching = rows.filter((row) => rowReaches(row, agentId));
      if (reaching.length === 0) return adapterConfig;
      const env = { ...asRecord(adapterConfig.env) };
      let changed = false;
      for (const row of reaching) {
        if (!isBlank(env[row.envKey])) continue;
        await ensureBinding(db, companyId, row.secretId, row.envKey, agentId);
        env[row.envKey] = secretRef(row.secretId);
        changed = true;
      }
      return changed ? { ...adapterConfig, env } : adapterConfig;
    },
  };
}

/**
 * Hook point for run preparation (ADR 0019): the run config with the scoped
 * secrets of the agent. Never fails a run: a broken scope only logs.
 */
export async function withSecretScopeEnv(
  db: Db,
  input: { companyId: string; agentId: string; lowTrust: boolean },
  adapterConfig: Record<string, unknown>,
  onError: (error: unknown) => void = () => {},
) {
  if (input.lowTrust) return adapterConfig;
  try {
    return await secretRequestService(db).withScopeEnv(input.companyId, input.agentId, adapterConfig);
  } catch (error) {
    onError(error);
    return adapterConfig;
  }
}

/** Issue lookup for the routes: the card's issue, in the company. */
export async function secretRequestIssue(db: Db, issueId: string) {
  const [row] = await db.select({
    id: issues.id,
    companyId: issues.companyId,
    assigneeAgentId: issues.assigneeAgentId,
    status: issues.status,
  }).from(issues).where(eq(issues.id, issueId));
  return row ?? null;
}

