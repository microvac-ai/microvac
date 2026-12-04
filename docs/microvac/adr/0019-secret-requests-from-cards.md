# 19. Agents request secrets through a masked card; the value never reaches the model

- Status: accepted
- Date: 2026-12-04

## Context

Agents need credentials they do not have (API keys for a new connector, for example). Microvac only lets an agent propose a secret whose value it already holds. Asking in a comment would put the value in the transcript.

## Decision

- Any agent may request a secret by name. The human types the value in a masked field of a decision card; it goes straight to the company vault and never passes through the model, comments, logs or run transcripts.
- A secret has a scope: requester only, all agents (including future ones), or a ticked list of agents. The agent suggests it; the human decides in the card and can change it later on the Secrets page.

## Consequences

- A new interaction kind with a write-only field, excluded from interaction payload storage and redaction-tested.
- "All agents" needs bindings created for agents hired after the secret.
