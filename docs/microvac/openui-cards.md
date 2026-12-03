# OpenUI cards

Design of rich decision and presentation cards written by agents in OpenUI Lang (grill of 2026-12-03). Terms: `GLOSSARY.md`. Architecture: ADR 0015 (plugin cards), ADR 0010 (Microvac UI), ADR 0009 (pages and card slot).

## What it is

An agent writes a card in OpenUI Lang (thesysdev/openui): the presentation (text, tables, option comparisons, charts) and its answer controls (actions, fields). Microvac draws it with its own components. A new kind beside the fixed kinds, which stay unchanged.

## Plugin `openui-cards`

Bundled Microvac plugin, disableable in Settings > Plugins.

| Half | Does |
| --- | --- |
| Server | Fills the `interaction.pluginCard.validate` hook: parses the body with `@openuidev/lang-core` against the card library, refuses with parser errors (the agent fixes and retries); validates answers against the declared actions and fields. Size cap: 64 KB of source. |
| Client | Registers its renderer in the Microvac UI card body registry; renders with `@openuidev/react-lang` and the card library. OpenUI packages pinned to an exact version and bundled in the plugin (not host modules). |
| Skill | Company skill provided by the plugin (plugin-managed skills, SDK), **generated** from the card library at build time, regenerated each release, so instructions and components never disagree. |

## Card library (V1)

Drawn with Microvac UI components, dark mode, readable on a 400 px phone. OpenUI's `@openuidev/react-ui` is not used.

- Markdown text, list, badges, callout (info / risk)
- Table
- Option comparison: options side by side, recommended one highlighted, pros/cons
- Tabs, fold
- Fields: choice, checkboxes, text, number
- Action buttons
- Bar and line charts (own SVG components; borrowing react-ui charts rejected: pre-1.0, d3 + zustand weight)

Not allowed: raw HTML, external images, links that run scripts.

## Behaviour

- **Layout**: the agent composes everything. The skill asks it explicitly to put the answer controls first and prominent so the human can answer quickly (answer-first by instruction, not enforced by the host).
- **Local state only**: tabs, folds, selections and field values change inside the card; no data query, no tool call, no network call from the card.
- **Answer**: the action clicked + field values as JSON (keys chosen by the agent) go to the agent via `/respond`; a readable summary lands in the thread (« Option B · budget = 300 »). An optional free note is always available.
- **Presentation card**: no action declared → a "Seen" button; does not block the agent, no wake-up.
- **No fallback**: other surfaces (classic page, upstream card, `paperclip-questions`, raw API) do not draw it; if the plugin is disabled, the card shows its title and "plugin openui-cards disabled". Push notifications use the title.

## Delivery order

1. Core: `plugin_card` kind, validation hook at creation and `/respond`, presentation-card behaviour (no block, no wake on "Seen"); tests.
2. Microvac UI: card body registry; `decisions-native` uses it for unknown `plugin_card` types (Decisions page, thread, answer session).
3. Plugin `openui-cards`: library, server validation, client renderer, generated skill.
4. Live check: an agent posts a decision card and a presentation card on a test issue; answer from a phone width, dark mode.
