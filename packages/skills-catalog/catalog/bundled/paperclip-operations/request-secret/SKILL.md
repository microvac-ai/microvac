---
name: request-secret
description: Ask the board for a credential (API key, token, password) through a masked card, so the value goes straight to the company vault and never through you. Use when a task needs a secret the company does not have yet.
key: paperclipai/bundled/paperclip-operations/request-secret
recommendedForRoles:
  - general
  - engineer
tags:
  - paperclip
  - microvac
  - secrets
  - cards
---

# Request a secret

When a task needs a credential you do not have, ask the board for it with a
**secret request**. The human types the value in a masked field on the card;
Microvac saves it in the company vault and gives it to you as an environment
variable on your next run. You never see the value, and it never appears in a
comment, a log or a transcript.

Never ask for a secret in a comment, a question or a plain card, and never
write a secret value anywhere yourself.

## Post the request

```
POST /api/issues/{issueId}/interactions
{
  "kind": "request_secret",
  "continuationPolicy": "wake_assignee",
  "payload": {
    "name": "openai/api-key",
    "description": "OpenAI API key for the embeddings job",
    "justification": "The nightly job calls the embeddings API.",
    "suggestedScope": { "kind": "requester" }
  }
}
```

- `name`: the secret's name in the vault. Letters, digits, `.`, `_`, `-`
  and single `/`. The environment variable is derived from it
  (`openai/api-key` → `OPENAI_API_KEY`); pass `envKey` to choose another one.
- `justification`: one or two sentences on why you need it. The human reads
  it before typing the value.
- `suggestedScope`: who should receive it. `requester` (only you, the
  default), `all` (every agent of the company, including later hires) or
  `{ "kind": "agents", "agentIds": [...] }`. The human has the last word.

## Read the outcome

You are woken when the human answers. The interaction's `result` says:

- `outcome: "set"`: the secret is in the vault. `envKey` is your variable;
  it is set on your next run. `conflictAgentIds` lists agents that already
  set that variable themselves and keep their own value.
- `outcome: "refused"`, with an optional `reason`: do without, or explain in
  a comment why the task is blocked.
- `outcome: "expired"`: nobody answered within 14 days.

The result never holds the value.
