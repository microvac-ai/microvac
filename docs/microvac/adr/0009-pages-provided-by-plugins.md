# 9. Pages provided by plugins, upstream page wrapped as `classic`

- Status: accepted
- Date: 2026-12-02

## Context

The upstream Decisions page (`ui/src/pages/WhatNeedsMe.tsx`) mixes decisions with blocked chains, agent failures and recovery actions, and puts triage controls before the answer. Microvac wants its own page, but users must be able to go back to the upstream one, and the direction for the fork is that every part of the UI can be replaced by a plugin. Moving the 976-line upstream file into a separate package would make every upstream merge conflict.

## Decision

A route shows the component of the **page plugin** selected for it. The host keeps a registry of page slots (`decisions`, `blocked` first) that the router reads; each slot has exactly one active occupant, chosen in the Microvac plugin settings.

- The upstream page stays where it is, compiled into the UI. A thin `classic` page plugin occupies the slot with it, reaching the component through the Microvac UI module (ADR 0010). Upstream merges touch nothing.
- The Microvac page is a client plugin like any other: built from TypeScript into a bundle that takes React, Cordis and Microvac UI from the host.
- Both `native` and `classic` ship bundled; `native` is enabled by default. Going back to upstream means replacing one plugin with the other in the settings: enabling an occupant for a slot disables the current one.
- The page component renders inside the host React tree (router, query client, company context), not through the kernel's separate slot renderer root.
- When no plugin occupies a slot, the router falls back to the upstream page, so a broken or removed plugin never leaves a blank route.

The same mechanism covers the interaction card (one slot used by the Decisions page and the issue thread) and the mobile bottom bar entries.

## Consequences

- Swapping back to upstream is a setting, not a rebuild.
- Client plugins now need a build step (esbuild, already a dependency); plain-JS client plugins keep working.
- The upstream page and card remain maintained by upstream only; Microvac does not patch them.
- Badges and counts that upstream computes for its own page (sidebar "Decisions" count) must come from the active page plugin, through a hook point, or they disagree with the page.
- A page upstream does not list (Blocked) gets its sidebar entry from its occupant (`navigation`, placed by the host with `<PageNavEntry>`), so the entry disappears with the plugin.
