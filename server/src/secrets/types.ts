import type {
  SecretProvider,
  SecretProviderConfigDiscoveryPreviewResult,
  SecretProviderDescriptor,
} from "@paperclipai/shared";
import type { DeploymentMode } from "@paperclipai/shared";

export interface StoredSecretVersionMaterial {
  [key: string]: unknown;
}

export type SecretProviderHealthStatus = "ok" | "warn" | "error";

export interface SecretProviderHealthCheck {
  provider: SecretProvider;
  status: SecretProviderHealthStatus;
  message: string;
  warnings?: string[];
  backupGuidance?: string[];
  details?: Record<string, unknown>;
}

export interface SecretProviderValidationResult {
  ok: boolean;
  warnings: string[];
}

export interface PreparedSecretVersion {
  material: StoredSecretVersionMaterial;
  valueSha256: string;
  fingerprintSha256?: string;
  externalRef: string | null;
  providerVersionRef?: string | null;
}

export interface RemoteSecretListEntry {
  externalRef: string;
  name: string;
  providerVersionRef?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface RemoteSecretListResult {
  secrets: RemoteSecretListEntry[];
  nextToken?: string | null;
}

export type SecretProviderClientErrorCode =
  | "access_denied"
  | "throttled"
  | "not_found"
  | "conflict"
  | "invalid_request"
  | "provider_unavailable"
  | "provider_sealed"
  | "provider_error";

export interface SecretProviderClientErrorOptions {
  code: SecretProviderClientErrorCode;
  provider: SecretProvider;
  operation: string;
  message: string;
  status?: number;
  rawMessage?: string | null;
  cause?: unknown;
}

const SECRET_PROVIDER_CLIENT_ERROR_STATUS: Record<SecretProviderClientErrorCode, number> = {
  access_denied: 403,
  throttled: 429,
  not_found: 404,
  conflict: 409,
  invalid_request: 422,
  provider_unavailable: 503,
  /** The vault is locked until a human unlocks it (ADR 0023, manual unlock mode). */
  provider_sealed: 423,
  provider_error: 502,
};

export class SecretProviderClientError extends Error {
  readonly code: SecretProviderClientErrorCode;
  readonly provider: SecretProvider;
  readonly operation: string;
  readonly status: number;
  readonly rawMessage: string | null;

  constructor(options: SecretProviderClientErrorOptions) {
    super(options.message);
    this.name = "SecretProviderClientError";
    this.code = options.code;
    this.provider = options.provider;
    this.operation = options.operation;
    this.status = options.status ?? SECRET_PROVIDER_CLIENT_ERROR_STATUS[options.code];
    this.rawMessage = options.rawMessage ?? null;
    if (options.cause !== undefined) {
      Object.defineProperty(this, "cause", {
        value: options.cause,
        enumerable: false,
        configurable: true,
      });
    }
  }
}

export function isSecretProviderClientError(error: unknown): error is SecretProviderClientError {
  return error instanceof SecretProviderClientError;
}

/** The provider vault a sealed-vault error came from, or null. */
export interface SealedVaultErrorDetails {
  provider: SecretProvider;
  providerConfigId: string | null;
}

/**
 * Error a provider throws when its vault is sealed (ADR 0023): resolution must
 * wait for a human to unlock it rather than fail the run.
 */
export class SealedVaultError extends SecretProviderClientError {
  readonly providerConfigId: string | null;

  constructor(input: { provider: SecretProvider; providerConfigId: string | null; operation: string; message?: string }) {
    super({
      code: "provider_sealed",
      provider: input.provider,
      operation: input.operation,
      message: input.message ?? "The secret vault is sealed until a human unlocks it",
    });
    this.name = "SealedVaultError";
    this.providerConfigId = input.providerConfigId;
  }
}

/** Finds a sealed-vault error in `error` or its causes. */
export function findSealedVaultError(error: unknown): SealedVaultErrorDetails | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (isSecretProviderClientError(current) && current.code === "provider_sealed") {
      return {
        provider: current.provider,
        providerConfigId: current instanceof SealedVaultError ? current.providerConfigId : null,
      };
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export interface SecretProviderRuntimeContext {
  companyId: string;
  secretId: string;
  secretKey: string;
  version: number;
}

export interface SecretProviderVaultRuntimeConfig {
  id: string;
  /** Owning company; set for stored vaults, absent on drafts. */
  companyId?: string;
  provider: SecretProvider;
  status: string;
  config: Record<string, unknown>;
}

export interface SecretProviderWriteContext {
  companyId: string;
  secretKey: string;
  secretName: string;
  version: number;
}

export interface SecretProviderModule {
  id: SecretProvider;
  descriptor(): SecretProviderDescriptor;
  validateConfig(input?: {
    deploymentMode?: DeploymentMode;
    strictMode?: boolean;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<SecretProviderValidationResult>;
  createSecret(input: {
    value: string;
    externalRef?: string | null;
    context?: SecretProviderWriteContext;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<PreparedSecretVersion>;
  createVersion(input: {
    value: string;
    externalRef?: string | null;
    context?: SecretProviderWriteContext;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<PreparedSecretVersion>;
  linkExternalSecret(input: {
    externalRef: string;
    providerVersionRef?: string | null;
    context?: SecretProviderWriteContext;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<PreparedSecretVersion>;
  updateExternalSecretValue?(input: {
    externalRef: string;
    value: string;
    context?: SecretProviderWriteContext;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<PreparedSecretVersion>;
  listRemoteSecrets?(input: {
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
    query?: string | null;
    nextToken?: string | null;
    pageSize?: number;
  }): Promise<RemoteSecretListResult>;
  discoverProviderConfigs?(input: {
    companyId: string;
    providerConfig: SecretProviderVaultRuntimeConfig;
    query?: string | null;
    nextToken?: string | null;
    pageSize?: number;
  }): Promise<SecretProviderConfigDiscoveryPreviewResult>;
  resolveVersion(input: {
    material: StoredSecretVersionMaterial;
    externalRef: string | null;
    providerVersionRef?: string | null;
    context?: SecretProviderRuntimeContext;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<string>;
  rotate?(input: {
    material: StoredSecretVersionMaterial;
    externalRef: string | null;
    providerVersionRef?: string | null;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<PreparedSecretVersion>;
  deleteOrArchive(input: {
    material?: StoredSecretVersionMaterial | null;
    externalRef: string | null;
    context?: SecretProviderWriteContext;
    mode: "archive" | "delete";
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<void>;
  healthCheck(input?: {
    deploymentMode?: DeploymentMode;
    strictMode?: boolean;
    providerConfig?: SecretProviderVaultRuntimeConfig | null;
  }): Promise<SecretProviderHealthCheck>;
  /**
   * Provider-specific vault operations (for example storing credentials or
   * unlocking a sealed vault). The route that calls it has checked board
   * access to the vault's company. The result goes back to the browser, so it
   * must never carry a credential or a secret value.
   */
  runAction?(input: SecretProviderActionInput): Promise<SecretProviderActionResult>;
  /**
   * Parses and normalises a vault config for a plugin-provided provider (the
   * shared validators only know the built-in shapes). Throws on invalid input.
   * The config is returned by the API, so it must hold no credential.
   */
  parseVaultConfig?(config: Record<string, unknown>): Record<string, unknown>;
}

export interface SecretProviderActionResult {
  /** Shown to the browser: never a credential or a secret value. */
  result: Record<string, unknown>;
  /** Keys merged into the vault config and saved (for example credential secret ids). */
  configPatch?: Record<string, unknown>;
  /** The action unlocked a sealed vault: runs that waited on it are woken. */
  unlocked?: boolean;
}

export interface SecretProviderActionInput {
  action: string;
  input: Record<string, unknown>;
  providerConfig: SecretProviderVaultRuntimeConfig;
  actor: { userId: string | null };
}
