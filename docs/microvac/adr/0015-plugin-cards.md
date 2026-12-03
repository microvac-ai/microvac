# 15. Plugin cards: one generic decision kind that plugins validate and draw

- Status: accepted
- Date: 2026-12-03

## Context

Agents need richer decision and presentation cards than the fixed kinds (question, confirmation, checkbox confirmation, item verdicts): comparisons, tables, charts, forms laid out by the agent. The first provider is the `openui-cards` plugin, built on OpenUI Lang (thesysdev/openui, MIT). Upstream's kind list and its validation are closed (`packages/shared/src/constants.ts` `ISSUE_THREAD_INTERACTION_KINDS`, `createIssueThreadInteractionSchema` in `packages/shared/src/validators/issue.ts`): a plugin cannot add a kind. The issue-thread card slot (ADR 0009) has a single occupant, already taken by `decisions-native`.

Options weighed: a hard-coded `rich_card` kind (one upstream edit per future card family), a plugin-owned table and routes outside interactions (loses the Decisions page, answer sessions, push, block reasons and agent wake-up), and one generic kind.

## Decision

- The core gets **one** new interaction kind, `plugin_card`. Payload: owning plugin key, card type, title (required), opaque body. Result: chosen action id (or none for an acknowledgement) and a JSON object of field values, plus a readable summary written to the thread.
- Validation goes through a kernel hook (`interaction.pluginCard.validate`, ADR 0001 hooks): the owning plugin's server half validates the body at creation and the answer at `/respond`. No active plugin for the key → creation refused (422) with a message naming the plugin.
- Answers use the existing `/respond` endpoint; wake-up, `awaiting_human_answer` block reason and resolver policies are unchanged.
- A card with no declared action is a **presentation card**: it does not wait for an answer and does not block the agent; "Seen" records an empty answer without waking the agent.
- Drawing: Microvac UI exposes a **card body registry** (renderer per `plugin_card` type). The answer-first card of `decisions-native` uses it for any type it does not know, on the Decisions page and in the thread. The single card slot stays as it is.
- No fallback: a plugin card whose plugin is disabled shows its title and "plugin X disabled", nothing else.

## Consequences

- Upstream edits are limited to the kind constant, one union member and one `applyHook` call per creation/answer path; every later card family is plugin-only.
- Upstream surfaces (classic Decisions page, upstream interaction card, `paperclip-questions`) do not draw plugin cards; this is accepted.
- The opaque body is stored as text; the plugin owns its format and its versioning.
