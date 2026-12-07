import {
  SECRET_PROVIDER_ID_RE,
  isBuiltinSecretProvider,
  type SecretProvider,
  type SecretProviderDescriptor,
} from "@paperclipai/shared";
import { awsSecretsManagerProvider } from "./aws-secrets-manager-provider.js";
import { localEncryptedProvider } from "./local-encrypted-provider.js";
import {
  gcpSecretManagerProvider,
  vaultProvider,
} from "./external-stub-providers.js";
import type { SecretProviderHealthCheck, SecretProviderModule } from "./types.js";
import { unprocessable } from "../errors.js";

const builtins: SecretProviderModule[] = [
  localEncryptedProvider,
  awsSecretsManagerProvider,
  gcpSecretManagerProvider,
  vaultProvider,
];

const builtinById = new Map<SecretProvider, SecretProviderModule>(
  builtins.map((provider) => [provider.id, provider]),
);

/**
 * Providers registered by Microvac plugins through the kernel
 * `secretProviders` service (ADR 0023). They are asked before the built-in
 * list and leave when their plugin stops.
 */
const stacks = new Map<SecretProvider, SecretProviderModule[]>();
const provided = new Map<SecretProvider, SecretProviderModule>();

/**
 * Registers `provider` in front of the built-in list until the returned
 * function runs. The newest registration of an id wins; removing it restores
 * the one it covered (a plugin reload overlaps the old and new instance).
 */
export function provideSecretProvider(provider: SecretProviderModule): () => void {
  // A built-in provider holds existing secrets: a plugin may add providers, never replace one.
  if (isBuiltinSecretProvider(provider.id)) {
    throw new Error(`Secret provider id "${provider.id}" is built in; a plugin cannot replace it`);
  }
  if (!SECRET_PROVIDER_ID_RE.test(provider.id)) {
    throw new Error(`Invalid secret provider id "${provider.id}"`);
  }
  const stack = stacks.get(provider.id) ?? [];
  stack.push(provider);
  stacks.set(provider.id, stack);
  provided.set(provider.id, provider);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const current = stacks.get(provider.id) ?? [];
    const index = current.lastIndexOf(provider);
    if (index >= 0) current.splice(index, 1);
    if (current.length === 0) {
      stacks.delete(provider.id);
      provided.delete(provider.id);
    } else {
      provided.set(provider.id, current[current.length - 1]!);
    }
  };
}

/** The running provider for `id`, or null when neither a plugin nor the core supplies it. */
export function findSecretProvider(id: SecretProvider): SecretProviderModule | null {
  return provided.get(id) ?? builtinById.get(id) ?? null;
}

export function getSecretProvider(id: SecretProvider): SecretProviderModule {
  const provider = findSecretProvider(id);
  if (!provider) throw unprocessable(`Unsupported secret provider: ${id}`);
  return provider;
}

function currentProviders(): SecretProviderModule[] {
  const list = builtins.map((builtin) => provided.get(builtin.id) ?? builtin);
  for (const provider of provided.values()) {
    if (!builtinById.has(provider.id)) list.push(provider);
  }
  return list;
}

export function listSecretProviders(): SecretProviderDescriptor[] {
  return currentProviders().map((provider) => provider.descriptor());
}

export async function checkSecretProviders(): Promise<SecretProviderHealthCheck[]> {
  return Promise.all(currentProviders().map((provider) => provider.healthCheck()));
}
