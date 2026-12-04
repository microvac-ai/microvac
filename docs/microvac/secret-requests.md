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
