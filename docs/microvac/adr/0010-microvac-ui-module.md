# 10. Microvac UI: the versioned module client plugins build on

- Status: accepted
- Date: 2026-12-02

## Context

Client plugins receive React, ReactDOM and Cordis from the page (`ui/src/microvac/kernel/static-modules.ts`) and nothing else. A page plugin (ADR 0009) needs the design system, Markdown rendering, the forms that answer a decision, the API client and the current company and user; rebuilding them in each plugin would diverge from the host, and exposing `ui/src` internals as they are would break plugins on every upstream merge. A marketplace of Microvac plugins is planned, which makes this surface a public contract.

## Decision

The host provides one more platform module, **Microvac UI**, with a curated and versioned API:

- base components (buttons, cards, menus, dialogs, badges, Markdown body…), re-exported from upstream components through a Microvac-owned facade;
- decision answer forms (question, confirmation, checkbox confirmation, item verdicts, approval), usable outside the upstream interaction card;
- data access: API client, current company, current user, query invalidation;
- upstream pages and components a `classic` plugin wraps (e.g. the Decisions page).

The module carries a semantic version; a plugin declares the range it needs and the host refuses to start a plugin it cannot satisfy, with the error shown in the plugin settings.

## Consequences

- Upstream renames are absorbed in the facade, not in every plugin.
- What is not in Microvac UI is private: a plugin that needs more asks for an addition.
- The facade is extra code to maintain at each upstream sync, checked by tests that import every export.
