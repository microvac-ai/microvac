# Bitwarden as a secret vault

Decisions: grill of 2026-12-07, ADR 0023. Terms: GLOSSARY.md (Secret provider, Provider vault, Managed / Linked secret, Shared collection, Microvac Bitwarden account, Sealed vault, Unlock mode).

## Today

- Providers are hard-coded in `server/src/secrets/provider-registry.ts`: `local_encrypted`, `aws_secrets_manager` (complete, the reference implementation), and `gcp_secret_manager` and `vault`, stubs that can only reference external secrets (`external-stub-providers.ts`).
- Contract: `SecretProviderModule` in `server/src/secrets/types.ts`. Enum `SECRET_PROVIDERS` in `packages/shared/src/constants.ts`.
- Provider vaults per company: table `company_secret_provider_configs`, UI Company Settings → Secrets → Vaults.
- Plugins can only consume secrets (`ctx.secrets.resolve`, capability `secrets.read-ref`).

## Behaviour

| Piece | Decision |
| --- | --- |
| Kernel service | `secretProviders`: `ctx.secretProviders.provide(module)` and removal when the plugin stops. Documented in `server-kernel.md` next to `adapters`. |
| Core hook | `getSecretProvider` / `listSecretProviders` check the kernel service before the built-in list. The provider id is no longer limited to the closed enum: a plugin-provided id is accepted when registered, and an unknown id stays an error. |
| Plugin | `packages/microvac-bitwarden`, a Microvac plugin bundled and off by default (`microvac.yml` entry). Provider id `bitwarden_password_manager`. |
| Bitwarden product | Password Manager through the `bw` CLI (API key login, `bw unlock`, `bw serve` not used). One `bw` process per Microvac instance, with its own app-data directory under the instance home. |
| `bw` binary | `bw` from the PATH, or the pinned official release downloaded on demand with SHA-256 verification. Never an npm dependency. |
| Account model | A dedicated Microvac Bitwarden account and a free organisation with two members (the human and the Microvac account) holding one shared collection. The vault config stores the organisation id and the collection id. |
| Credentials | Entered in the plugin panel (client id, client secret, master password in automatic mode). Stored as `local_encrypted` secrets and referenced by the vault config. Never in logs, the configuration journal or API responses. |
| Unlock mode | `manual` (default) or `automatic`. In manual mode, the vault is sealed after each restart: health shows "sealed", a decision card with a masked field asks the human to unlock, and the password is kept only in server memory. On the author's instance: `automatic`. |
| Sealed behaviour | Resolving a secret from a sealed vault puts the run in a waiting state (block reason "vault sealed") instead of failing it. Unlocking wakes the waiting runs. |
| Item mapping | Item name = secret name. Value = login password, or the note of a secure note. A custom field is referenced as `<itemId>#<field>`. Managed secrets are created as login items in the shared collection. |
| Versions | No Bitwarden versions. Resolution always returns the current value. When the fingerprint differs from the last recorded version, a new Microvac version is recorded. `rotate` rewrites the item's password (kept in Bitwarden's history). |
| Sync | `bw sync` before list/import, on a miss, and every 5 minutes while unlocked. |
| Link / import | `listRemoteSecrets` lists the shared collection (names and ids only), and import creates linked secrets (metadata only, value never copied). |
| Delete / archive | Never deletes or trashes anything in Bitwarden, managed or linked. Microvac only drops its own record. |
| Default vault | The Bitwarden vault becomes the company default for new secrets (secret requests from cards included, ADR 0019). |
| Migration | Command `microvac secrets migrate --to <vaultId> [--dry-run]`. It copies the values of existing `local_encrypted` secrets into the shared collection as managed secrets, re-points the bindings, and keeps the old local versions until an explicit purge. Run only after validation on the real instance. |
| Agent access | Unchanged: per-agent bindings and secret scope decide which agent gets which secret in its runs. |

## Implementation (PR feat/bitwarden-secret-provider)

| Piece | Where |
| --- | --- |
| Kernel service and core hook | `server/src/microvac/kernel/secret-providers.ts`, `server/src/secrets/provider-registry.ts`; `SecretProvider` = built-in ids or any registered plugin id (`isBuiltinSecretProvider` in `packages/shared/src/constants.ts`). |
| Plugin | `packages/microvac-bitwarden` (`provider.js`, `cli.js` single `bw` queue, `binary.js` pinned `bw` 2026.11.1 with SHA-256). `bw` app data under `<instance>/secret-providers/bitwarden_password_manager/`. |
| Vault panel | Generic: the provider descriptor carries a `vaultPanel` (guide, config fields, actions), drawn in Company Settings → Secrets → Vaults (`ui/src/microvac/secret-providers/PluginVault.tsx`). Actions go to `POST /api/microvac/companies/:companyId/secret-provider-configs/:configId/actions/:action`, a path kept out of the HTTP logs; only the action name reaches the activity log. |
| Sealed vault | `SealedVaultError` (HTTP 423). A run whose secret resolution meets it fails with `configuration_incomplete`, reason `vault_sealed` (`classifySealedVaultFailure` in `run-preparation.ts`), so the existing recovery does not retry it. An unlock card (a `request_secret` card with `vaultUnlock`, server-only, the value goes to the provider's `unlock` action and is never stored) is posted on the issue, and the block reason `vault_sealed` shows it on the board. An unlock, from the card or the panel, wakes the assignee of each parked run. |
| Default vault | `secretService.companyDefaultVault`: the company's default vault when it is a running plugin vault; the secret-request cards (ADR 0019) create their secrets there. |
| Migration | `microvac secrets migrate -C <companyId> --to <vaultId> [--dry-run]` → `POST /api/microvac/companies/:companyId/secret-provider-configs/:vaultId/migrate` (`migrate.ts`). Each secret keeps its id, so bindings follow; a binding pinned to the moved version is re-pointed to the new one. Skips the vaults' own credentials, secrets pinned to an older version, system and personal secrets. Old local versions stay as `previous`; the purge is not implemented yet. |

Deviations from the behaviour table:

- The plugin panel lives on the vault card (Secrets → Vaults), not on the plugin's detail page under Settings → Plugins: the panel acts on a company vault, and Settings → Plugins is instance-wide. The plugin itself is still enabled in `microvac.yml` / Settings → Plugins.
- "A waiting state" reuses `configuration_incomplete` (a failed run with reason `vault_sealed` that recovery leaves alone) plus a block reason and an explicit wake, rather than a new run status.
- Versions: resolution returns the current Bitwarden value; a changed fingerprint is not yet recorded as a new Microvac version (the provider cannot write version rows from `resolveVersion`).

## Human setup (guide in the plugin panel)

1. Create the dedicated Bitwarden account (bitwarden.com, US region) and enable its personal API key.
2. Create a free organisation, invite the Microvac account, create the collection "Microvac", and give the Microvac account access to that collection only.
3. In Microvac: Settings → Plugins → Bitwarden → enable it, then enter the API key, region, organisation and collection. Choose the unlock mode.

## Acceptance

- Unit tests run against a fake `bw` (a script on the PATH). The CI never talks to Bitwarden.
- Redaction tests: no credential or secret value in logs, journal, API responses or run transcripts.
- Sealed vault: a run that needs a Bitwarden secret waits, then resumes after unlock.
- Delete or archive of a managed secret leaves the Bitwarden item intact.
- Real check on the author's instance: create, link, resolve in a run, rotate, restart in manual and in automatic mode. The migration command runs only after this check, with `--dry-run` first.
- Dark-mode screenshots of the plugin panel, the vault health and the unlock card, desktop and mobile.

## Unproven assumptions

| Assumption | Why it matters | Blocks |
| --- | --- | --- |
| `bw` unlocks without a TTY with `--passwordenv` and the API key login works for an organisation member | Automatic mode and server use | Provider implementation |
| A free organisation allows 2 members and the collection-scoped access described | Account model | Human setup |
| `bw list items --collectionid` returns only the shared collection for the Microvac account | Scope guarantee | Link/import |
| The secret resolution path can park a run instead of failing it | Sealed behaviour | Sealed vault acceptance |
| The provider id can leave the closed `SECRET_PROVIDERS` enum without a DB migration (column is `text`) | Plugin-provided ids | Core hook |

## Guardrails

- Do not modify Hermes (`~/.hermes/hermes-agent`) or its config. Hermes is out of scope (MON-1322).
- Never put a real Bitwarden credential in the repo, tests, fixtures or CI.
- Do not run the migration on the live instance (`microvac.service`, `~/.paperclip/instances/default`) without the human's go.
- Do not open a PR upstream (paperclipai/paperclip).

## Out of scope

- Hermes plugin reading the shared collection: MON-1322.
- Bitwarden Secrets Manager provider, 1Password and others: future plugins on the same service.
- Self-hosted Bitwarden or Vaultwarden: the region setting accepts a server URL, but it is not tested.
