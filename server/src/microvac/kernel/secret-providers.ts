import { Context, Service } from "@deepseek-ai/cordis";
import { provideSecretProvider } from "../../secrets/provider-registry.js";
import { SealedVaultError, SecretProviderClientError, type SecretProviderModule } from "../../secrets/types.js";
import { secretProviderPluginHost, type SecretProviderPluginHost } from "../secret-providers/host.js";

declare module "@deepseek-ai/cordis" {
  interface Context {
    secretProviders: SecretProviderHost;
  }
}

/**
 * Kernel service through which trusted Microvac plugins provide secret
 * providers (ADR 0023; Bitwarden is the first). A provider belongs to the
 * plugin that provided it: the core registry asks it before the built-in
 * list, and it leaves when that plugin stops.
 */
export class SecretProviderHost extends Service {
  constructor(ctx: Context) {
    super(ctx, "secretProviders");
  }

  /** Registers `provider` for the calling plugin; returns a function that removes it. */
  provide(provider: SecretProviderModule): () => void {
    const dispose = this.ctx.effect(() => provideSecretProvider(provider), `secretProviders/${provider.id}`);
    return () => void dispose();
  }

  /**
   * Error classes a provider throws: the core maps them to HTTP statuses, and
   * a `SealedVaultError` parks the run instead of failing it.
   */
  get errors(): { SecretProviderClientError: typeof SecretProviderClientError; SealedVaultError: typeof SealedVaultError } {
    return { SecretProviderClientError, SealedVaultError };
  }

  /** What a provider may ask of the server: its data directory, its credentials, and run wake-ups. */
  get host(): SecretProviderPluginHost {
    return secretProviderPluginHost;
  }
}
