import { z } from "zod";

/**
 * Secret requests (ADR 0019): an agent asks for a secret it does not have; the
 * human types the value in a masked field of a `request_secret` card. The
 * value goes straight to the company vault through the Microvac fulfil route
 * and is never stored in the interaction, a comment, a log or a transcript.
 */

/** Same cap as agent secret proposals. */
export const SECRET_REQUEST_MAX_VALUE_BYTES = 64 * 1024;
/** Pending requests expire like secret proposals. */
export const SECRET_REQUEST_EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;

export const SECRET_REQUEST_SCOPE_KINDS = ["requester", "all", "agents"] as const;
export type SecretRequestScopeKind = (typeof SECRET_REQUEST_SCOPE_KINDS)[number];

const SECRET_NAME_RE = /^[^/\s]+(?:\/[^/\s]+)*$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const secretRequestScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("requester") }),
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("agents"), agentIds: z.array(z.string().guid()).min(1).max(500) }),
]);
export type SecretRequestScope = z.infer<typeof secretRequestScopeSchema>;

/** Environment variable a secret name maps to by default: `openai/api-key` gives `OPENAI_API_KEY`. */
export function secretRequestEnvKey(name: string): string {
  const key = name.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  const safe = /^[A-Z_]/.test(key) ? key : `_${key}`;
  return safe.slice(0, 120);
}

/**
 * Set on a card the server posts when a run needs a sealed vault (ADR 0023):
 * the masked value is the vault's unlock password, kept only in server
 * memory, and no secret is created. Only the server sets it.
 */
export const secretRequestVaultUnlockSchema = z.object({
  providerConfigId: z.string().guid(),
  provider: z.string().min(1).max(64),
  vaultName: z.string().max(200),
});
export type SecretRequestVaultUnlock = z.infer<typeof secretRequestVaultUnlockSchema>;

const secretRequestBaseSchema = z.object({
  name: z.string().trim().min(1).max(200).regex(SECRET_NAME_RE, "Secret name must be a slash-separated path without empty segments"),
  description: z.string().trim().max(1000).nullable().optional(),
  justification: z.string().trim().min(1).max(4000),
  suggestedScope: secretRequestScopeSchema.default({ kind: "requester" }),
  vaultUnlock: secretRequestVaultUnlockSchema.nullable().optional(),
});

/** What the agent sends. The environment variable defaults from the name. */
export const createSecretRequestPayloadSchema = secretRequestBaseSchema.extend({
  envKey: z.string().trim().max(120).regex(ENV_KEY_RE, "envKey must be an environment variable name").optional(),
}).transform(({ vaultUnlock, ...payload }) => ({
  ...payload,
  ...(vaultUnlock ? { vaultUnlock } : {}),
  description: payload.description ?? null,
  envKey: payload.envKey ?? secretRequestEnvKey(payload.name),
  requesterAgentId: null as string | null,
}));

/** What is stored: the server sets the requesting agent from the actor. Never a value. */
export const secretRequestPayloadSchema = secretRequestBaseSchema.extend({
  description: z.string().nullable().default(null),
  envKey: z.string().regex(ENV_KEY_RE),
  requesterAgentId: z.string().guid().nullable().default(null),
  vaultUnlock: secretRequestVaultUnlockSchema.nullable().default(null),
});

/** Body of the Microvac fulfil route. The only place a value travels. */
export const fulfilSecretRequestSchema = z.object({
  value: z.string().min(1).refine(
    (value) => new TextEncoder().encode(value).length <= SECRET_REQUEST_MAX_VALUE_BYTES,
    `Secret value must be at most ${SECRET_REQUEST_MAX_VALUE_BYTES} bytes`,
  ),
  scope: secretRequestScopeSchema,
});

export const secretRequestResultSchema = z.object({
  version: z.literal(1),
  /** `set` when the human saved the value; otherwise how the card closed. */
  outcome: z.enum(["set", "unlocked", "refused", "expired", "withdrawn", "issue_closed", "addressee_deleted", "skipped"]),
  reason: z.string().nullable().optional(),
  secretId: z.string().guid().nullable().default(null),
  secretName: z.string().nullable().default(null),
  envKey: z.string().nullable().default(null),
  scope: secretRequestScopeSchema.nullable().default(null),
  /** Agents the secret was bound to, and the ones skipped because their variable already held another value. */
  boundAgentIds: z.array(z.string()).default([]),
  conflictAgentIds: z.array(z.string()).default([]),
});

/** Scope of a company secret as the Secrets page shows and edits it. */
export const secretAgentScopeSchema = z.object({
  secretId: z.string().guid(),
  /** `null` when Microvac does not manage the secret's scope: `agentIds` lists its current agent bindings. */
  scope: z.enum(SECRET_REQUEST_SCOPE_KINDS).nullable(),
  envKey: z.string().nullable(),
  agentIds: z.array(z.string()),
});

export const updateSecretAgentScopeSchema = z.object({
  scope: secretRequestScopeSchema,
  envKey: z.string().trim().max(120).regex(ENV_KEY_RE, "envKey must be an environment variable name").optional(),
});

export type CreateSecretRequestPayload = z.input<typeof createSecretRequestPayloadSchema>;
export type SecretRequestPayload = z.infer<typeof secretRequestPayloadSchema>;
export type FulfilSecretRequest = z.infer<typeof fulfilSecretRequestSchema>;
export type SecretRequestResult = z.infer<typeof secretRequestResultSchema>;
export type SecretAgentScope = z.infer<typeof secretAgentScopeSchema>;
export type UpdateSecretAgentScope = z.infer<typeof updateSecretAgentScopeSchema>;
