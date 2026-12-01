# 4. Dynamic client plugins and a single slot registry

- Status: accepted
- Date: 2026-12-01

## Context

The three changes and future plugins need UI. Options were plugins compiled into the Vite build, or DSH-style dynamic loading. Paperclip already has its own slot system for isolated plugins (`ui/src/plugins/slots.tsx`).

## Decision

The browser runs a Cordis kernel from the start. Client plugins are loaded dynamically through `dsh-client-modules` (served under `/plugins`, no UI rebuild to add one). The kernel's slot service (`dsh-client-ui-slots`) is the **only** slot registry; Paperclip plugin slots are mapped onto it so isolated plugins keep working. Plugin settings live in `microvac.yml` (hot reload); a settings screen is generated from each plugin's config schema, plus a slot for custom panels.

## Consequences

- Even the purely UI change (unassigned default) is a plugin.
- The browser kernel is a heavy PR before the first visible change.
- DSH's iframe "realm" isolation is not a security boundary and is not relied on.
