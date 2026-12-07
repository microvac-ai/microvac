# 23. Secret providers come from Microvac plugins; Bitwarden Password Manager is the first

- Status: accepted
- Date: 2026-12-07

## Context

The human wants to keep the passwords his agents may use in his usual Bitwarden app, in one place he controls, and have Microvac read and write them. Microvac's secret providers are hard-coded in `server/src/secrets/provider-registry.ts`: local encrypted, AWS Secrets Manager, and GCP and Vault stubs that can only reference external secrets. Plugins can consume secrets (`ctx.secrets.resolve`) but cannot provide a vault. Microvac must stay independent of Hermes and gain features through plugins.

Bitwarden has two products. Secrets Manager is built for machines (access tokens, no master password). Password Manager is the app the human uses every day, but machines can only reach it through the `bw` CLI, which needs the master password to unlock.

## Decision

- The kernel gains a **secret providers** service: a Microvac plugin calls `ctx.secretProviders.provide(module)` with a module implementing the existing `SecretProviderModule` contract, exactly as adapters use `ctx.adapters.provide`. The core registry asks this service before its built-in list, and a provider leaves when its plugin stops.
- Bitwarden support is a trusted **Microvac plugin** (`packages/microvac-bitwarden`), bundled with Microvac and off by default. It is not an isolated plugin: a vault sees every secret value, so worker isolation protects nothing here.
- It targets **Password Manager**, not Secrets Manager. Microvac signs in with a dedicated Bitwarden account that belongs to a free two-member organisation with the human, and sees only one shared collection. The human's personal vault is never reachable.
- Credentials (API key and, in automatic unlock mode, the master password) are entered in the plugin's panel in the web UI and stored as local encrypted secrets. Microvac shares nothing with Hermes and reads no file Hermes owns.
- **Unlock mode** is a vault setting: manual by default (the human unlocks after each restart and the password stays in memory), automatic on the author's own instance.
- Parity with AWS: managed secrets plus linking and import of existing items. Microvac **never deletes** anything in Bitwarden. Deleting or archiving only drops Microvac's record.
- Bitwarden becomes the default vault of the company for new secrets. Existing local secrets move through an explicit migration command, run after the provider is validated on the real instance.

## Consequences

- One hook in upstream code (the provider registry lookup). Other vaults (1Password, Secrets Manager, a real HashiCorp Vault) become plugins without touching the core.
- A server that restarts in manual mode has a **sealed vault**: runs that need its secrets wait instead of failing, and a decision card asks the human to unlock.
- Bitwarden items have no versions. The provider always resolves the current value and records a new Microvac version when the fingerprint changes. Pinning an old version is not supported for this provider.
- The `bw` CLI is not bundled because of its licence and its 30 MB size. The plugin uses `bw` from the PATH or downloads the pinned official release and checks its SHA-256.
- In automatic mode, the master password of the Microvac Bitwarden account sits on the server, encrypted with the instance's local key. A compromised server exposes the shared collection, never the human's personal vault.
- Hermes keeps its own mechanism, Secrets Manager or `.env`. A Hermes plugin that reads the same collection is a separate project (MON-1322).
