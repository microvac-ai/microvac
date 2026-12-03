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
| Skill | **Generated** from the card library at build time, so instructions and components never disagree. Shipped in the app skills catalog, not as a plugin-managed skill: see « Plugin (as built, step 3) ». |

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

## Core contract (as built)

Choices made while building step 1, within ADR 0015:

- **Create**: `POST /issues/:id/interactions` with `kind: "plugin_card"`, a required `title` and `payload: { plugin, type, body }`. The body is opaque text, at most 64 KB of UTF-8.
- **Actions are declared by the plugin, not the agent**: at creation the hook returns `{ status: "valid", actions }`, and the server stores `payload.actions`. An empty list makes a presentation card. An `actions` field sent by the agent is dropped.
- **Hook**: `interaction.pluginCard.validate` (`server/src/microvac/plugin-cards/validation.ts`). A handler answers only for its own `payload.plugin` and returns the value unchanged otherwise. When nobody answers, the server returns 422 with `code: "plugin_card_plugin_inactive"` and the plugin key. A rejection returns 422 with `code: "plugin_card_invalid"` and the plugin's `errors`.
- **Answer**: `POST /issues/:id/interactions/:interactionId/respond` with `{ pluginCard: { actionId, values, note? } }`. The server checks `actionId` against the stored actions, then asks the plugin to validate the values. The stored result is `{ version: 1, actionId, values, note, summaryMarkdown }`. The summary is the plugin's, or a generic « action · key = value » line.
- **Presentation card**: stored with `continuationPolicy: "none"`. It is not an active decision, so it does not hold the conversation, does not show « Awaiting your answer » and is not listed as an open decision in the attention feed (it stays on the task). "Seen" is `{ pluginCard: { actionId: null } }`. It needs no plugin, so a card can be acknowledged even after its plugin is disabled.
- **Decision card**: `continuationPolicy` defaults to `wake_assignee`. Answering wakes the assignee like any resolved interaction.
- **Chat channels** (Slack and others) do not receive plugin cards, because only the plugin can draw them.
- **Upstream surfaces**: the upstream thread cards draw a plugin card through `ui/src/microvac/plugin-cards/PluginCardBody.tsx`, which is the Microvac UI frame `cards.PluginCard`.

## Microvac UI (as built, step 2)

- The card body registry is `cards` in Microvac UI 1.3.0. See `docs/microvac/page-plugins.md`, « Microvac UI cards ». Renderers are keyed by plugin and type; `"*"` covers every type of a plugin.
- The registry gives one frame, `cards.PluginCard`, used everywhere: in the thread through `decisions-native`'s answer-first card, on the Decisions page and in the answer session through the upstream answer form (`decisions.AnswerForm` → upstream card → `PluginCardBody`). So a plugin card looks the same on every surface, and the « disabled » message is written in one place.
- An answer refreshes the same queries as the other decisions (`invalidateInteractionRecordViews`). The answered card leaves the Decisions list, and the answer session moves to the next card.

## Plugin (as built, step 3)

Package `packages/microvac-openui-cards` (`@microvac/plugin-openui-cards`), bundled and in the default `microvac.yml` entries (id `openui-cards`). An instance whose `microvac.yml` already exists does not get it automatically: add it in Settings > Plugins (or ask Daneel).

- **Card library**: `src/library.js`, one definition (Zod props + description per component) shared by the server, the client and the skill. Payload `plugin: "openui-cards"`, `type: "openui"`, root component `Card`. Components: `Text`, `List`, `Badges`, `Callout`, `Table`, `Options`/`Option`, `BarChart`/`LineChart`/`Series`, `Choice`, `Checkboxes`, `TextField`, `NumberField`, `Actions`/`Button`, `Fold`, `Tabs`/`Tab`.
- **Server** (`src/index.js`, `src/validate.js`): parses the body with `@openuidev/lang-core` 1.2.0 and walks the tree with the same Zod schemas. Errors are sentences naming the statement (« root.0: series "s" has 1 values for 2 labels. »), 20 at most. Refused besides the schemas: `$variables`, `Query`, `Mutation` and `@` functions, raw HTML and Markdown images in any text, duplicate button ids or field names, fields without a button. The buttons become the card's actions; none makes a presentation card. At `/respond` it checks each value against its field (option lists, min/max, required) and writes the summary « Button label · name = value », then the note.
- **Client** (`src/client.tsx`, built into `lib/client.js`): registers `OpenUICard` for (`openui-cards`, `openui`) in the Microvac UI card registry. `@openuidev/react-lang` 1.2.0 draws the program with renderers built on Microvac UI components; the charts are own SVG (`src/charts.tsx`) with the host's chart tokens. Field values live in a React context of the card; a button sends `{ actionId, values, note }` through the host's `answer`. An answered card shows its values read-only.
- **Microvac UI 1.4.0** exposes the form, tab and fold components the renderers need (`Input`, `Textarea`, `Checkbox`, `Label`, `Tabs*`, `Collapsible*`).
- **Bundle**: OpenUI and Zod are bundled in the plugin, not host modules, so the bundle is minified (`dsh.client.minify`, new option of `build-client-plugin.mjs`): about 560 KB, 130 KB gzipped. It loads only `@microvac/ui`, `react` and `react/jsx-runtime` from the page.
- **Telemetry**: `@openuidev/lang-core`'s runtime telemetry is opt-in (`OPENUI_RUNTIME_TELEMETRY_ENABLED`), so the plugin sends nothing. Its install script (anonymous install ping) does not run: `@openuidev/lang-core` is in `pnpm.neverBuiltDependencies`.

Deviation from the design: **the skill is not a plugin-managed skill.** Plugin-managed skills belong to Paperclip plugins (a `plugins` row, a manifest, a worker); Microvac kernel plugins have none of them, and `microvac.skill` is the short configuration hint Daneel reads (8 000 characters at most). The simplest alternative that keeps the skill generated from the library: `scripts/generate-skill.mjs` writes it into the app skills catalog, `packages/skills-catalog/catalog/bundled/paperclip-operations/openui-cards/SKILL.md` (key `paperclipai/bundled/paperclip-operations/openui-cards`), and a test fails when it is stale. Companies install it from the skills catalog like the other bundled operating skills. To change the library: edit `src/library.js`, then run `pnpm --filter @microvac/plugin-openui-cards build:skill`, `pnpm --filter @microvac/plugin-openui-cards build:client` and `pnpm --filter @paperclipai/skills-catalog build:manifest`.
