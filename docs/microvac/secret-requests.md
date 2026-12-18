# Secret requests from cards

Decisions: grill of 2026-12-04, ADR 0019. Lifts the Daneel spec's out-of-scope item "secret vault fillable from cards".

## Today

Agents can only **propose** a secret whose value they already have (`company_secret_proposals`, kinds `secret` and `binding`); a human approves. An agent cannot ask for a secret it does not have.

## Behaviour

| Piece | Decision |
| --- | --- |
| Who asks | Any agent, through a tool/API call `requestSecret({ name, description, justification, suggestedScope })` from a run. |
| Card | A secret request card on the run's issue: name, description, justification, a masked value field, and the scope. Push notification like other decision cards. |
| Value path | Typed by the human in the card, sent straight to the secrets service. It never goes through the model, a comment, a log or the run transcript; the response to the agent only says set / refused. |
| Vault | One company vault (`company_secrets`). |
| Scope | Stored with the secret: `requester` (the asking agent only), `all` (every agent of the company, including agents created later), `agents` (a ticked list). The agent suggests one; the human can change it in the card before saving. Implemented with agent bindings (`company_secret_bindings`, env key = the secret's key). |
| After | The requesting run is woken (wake_assignee) and the secret is available as an environment variable on its next run. |
| Refuse / expire | Refuse button; pending requests expire like proposals (14 days). |
| Secrets page | Shows the scope of every secret and lets the admin change it. |

## Acceptance

- Tests: the value never appears in run logs, comments or interaction payloads (redaction test), scope `all` reaches an agent created after the secret.
- Dark-mode screenshots of the card, desktop and mobile.

## Implementation

- Contract: `packages/shared/src/microvac/secret-request.ts`. The agent posts an interaction of kind `request_secret` (`POST /api/issues/:id/interactions`, skill `request-secret`); the requester comes from the run actor, the env key from the name (`openai/api-key` → `OPENAI_API_KEY`) unless given. The kind is `human_only` and never published to chat.
- The human answers through `POST /api/microvac/issues/:issueId/secret-requests/:id/fulfil` (`{ value, scope }`) or `/refuse`; the generic `/respond` refuses the kind. These paths are in the secret-sensitive HTTP log family. The value goes to `secretService.create` and nowhere else; the card result holds the secret id, env key, scope, bound and conflicting agents.
- Scope: `microvac_secret_scopes` (one row per secret). Setting it creates `company_secret_bindings` rows (`env.<KEY>`, label `microvac-secret-scope`) for the agents in scope and drops the ones it no longer covers. Each run adds the env bindings of the scopes that reach its agent (`withSecretScopeEnv`, a hook in run preparation), so `all` reaches agents hired later. An agent's own value for the same variable wins and is reported as a conflict. Low-trust review runs get nothing extra.
- Expiry: a saved-deadline delivery queue (`microvac-secret-request-expiry`, like secret proposals) closes pending requests older than 14 days.
- Secrets page: a Scope section on each company secret (`GET/PUT /api/microvac/companies/:companyId/secret-scopes`). The plugin draws it in the page's `microvac.secret-detail` slot (`MICROVAC_SECRET_DETAIL_SLOT`), so it disappears while `@microvac/plugin-secret-requests` is off and comes back with its stored scopes when the plugin is on again (MON-1837).
