# Page plugins

How a Microvac plugin provides a whole page, a navigation badge and its
client code. Decisions: [ADR 0009](adr/0009-pages-provided-by-plugins.md),
[ADR 0010](adr/0010-microvac-ui-module.md). The Decisions and Blocked pages
built on this are specified in [decisions.md](decisions.md).

## Page slots

A route whose page a plugin may provide renders `<PageSlot slot fallback>`
(`ui/src/microvac/pages/PageSlot.tsx`). Today: `decisions` (fallback: the
upstream `WhatNeedsMe` page), `dashboard` (fallback: the upstream Dashboard
page). Its client plugin provides the page:

```ts
export const name = "@microvac/plugin-decisions";
export const inject = ["pages"];
export function apply(ctx) {
  ctx.pages.provide("decisions", { id: name, component: DecisionsPage, useCount });
}
```

- The component renders inside the host React tree, so it reads the host
  router, query cache and company through Microvac UI.
- One occupant shows per slot: the latest provider; the previous one comes back
  when it leaves, and the upstream page when none is left. Choosing which plugin
  occupies a slot is a plugin setting (enable one, disable the other).
- A page that throws while rendering is replaced by the upstream page.
- While the browser kernel starts, the slot shows nothing instead of flashing
  the upstream page; it stops waiting after 5 s (`kernel/readiness.ts`).

## Count hook point

`useCount({ companyId })` is a React hook giving the count of the page. The
navigation badges of the slot (sidebar, mobile bottom bar) read it through
`<PageCount slot fallback companyId>`, so a badge always matches its page.
Returning `undefined`, or no `useCount`, keeps the upstream count.

## Component slots

A slot can also stand for a component inside an upstream page. The host passes
the upstream component's props to the occupant:

| Slot | Upstream component | Shown in |
| --- | --- | --- |
| `interaction-card` | `IssueThreadInteractionCard` | issue thread (`InteractionCardSlot`) |

The bundled `decisions-classic` plugin fills `decisions` and `interaction-card`
with the upstream page and card, unchanged: it proves the slots without a
visible change, and switching back to it restores the upstream experience.

The bundled `decisions-native` plugin (`packages/microvac-decisions-native`,
enabled by default) fills the same slots with the Microvac Decisions page
(`docs/microvac/decisions.md`) and gives its count. Enable one of the two in
`microvac.yml`, not both: the one started last wins.

The bundled `blocked` plugin (`packages/microvac-blocked`, enabled by default)
fills `blocked` with the Blocked page and its count, and adds a `blocked`
bottom bar entry the instance layout can list. Without it, `/blocked` opens the
Inbox Blocked tab.

The bundled `dashboard-classic` plugin (`packages/microvac-dashboard-classic`,
**off by default** — not in `DEFAULT_ENTRIES`) fills `dashboard` with the
classic Dashboard page and a sidebar `navigation` entry to `/dashboard`.
`/dashboard`'s route always falls back to the same Dashboard page, so it stays
reachable while the plugin is off; only the sidebar entry depends on it. See
[ADR 0035](adr/0035-dashboard-page-plugin-and-macro-overview.md).

The bundled `home-overview` plugin (`packages/microvac-home-overview`,
**enabled by default** — in `DEFAULT_ENTRIES`, unlike `dashboard-classic`)
fills `home` and `home-all-companies` with the macro overview home page and
its All companies block, with no navigation entry. `/home`'s route
(`App.tsx`) and the All-companies `"home"` case
(`MicrovacCompanyOutlet.tsx`) fall back to the classic Dashboard (single
company, or All companies) while the plugin is off, so both stay reachable
either way; the aggregation's data
(`server/src/microvac/home-dashboard`, database-backed) is unaffected by the
plugin's on/off state. See
[ADR 0040](adr/0040-home-overview-page-plugin-default-on.md), which revises
[ADR 0035](adr/0035-dashboard-page-plugin-and-macro-overview.md).

## Styling a client plugin

The page's Tailwind build scans the files of `packages/microvac-*/src` (`ui/src/index.css`,
`@source`), so the bundled plugins use the host's utility classes. A plugin
installed from elsewhere is not scanned: it uses the Microvac UI components, or
classes the host already uses, or its own CSS.

## Microvac UI form components (since 1.4.0)

The host's own `Input`, `Textarea`, `Checkbox`, `Label`, `Tabs` (`TabsList`,
`TabsTrigger`, `TabsContent`) and `Collapsible` (`CollapsibleTrigger`,
`CollapsibleContent`), with the same props as in `ui/src/components/ui`. A card
or a page built with them follows the host's tokens and dark mode.

## Microvac UI cards (since 1.3.0)

The card body registry of ADR 0015 (`ui/src/microvac/ui-module/cards.tsx`):

- `cards.register(plugin, type, Renderer)`: the renderer of one plugin card
  type, or `"*"` for all the plugin's types. Returns the function that removes
  it; call it when the plugin stops.
- `cards.lookup(plugin, type)` / `cards.useRenderer(plugin, type)`: the
  renderer, or `null` when the plugin is not running.
- `cards.respond(issueId, interactionId, { actionId, values, note })`: the
  `/respond` call of a plugin card.
- `<cards.PluginCard interaction>`: the host frame. It shows the title, then the
  body drawn by the renderer, or « Plugin X disabled » when no renderer is
  registered. It adds « Seen » on a pending presentation card, the answer
  summary, and the error of a refused answer.

A renderer receives `{ card, answerable, answer }`. `card` holds the title, the
plugin, the type, the opaque body, the declared actions, `presentation`, the
status and the result. `answer({ actionId, values })` sends the answer. It
rejects with the server's message, which the frame also shows. Keep the state of
inputs inside the renderer, and make no network calls of your own.

The upstream thread cards and `decisions-native` (Decisions page, thread, answer
session) draw every `plugin_card` through `cards.PluginCard`.

## Microvac UI tasks (since 1.2.0)

For pages that act on tasks without importing upstream files:

- `tasks.list(companyId, filters)`: every matching task, all pages read
  (`status`, `blockReason` with `*` for any registered reason, `includeBlockedBy`).
- `tasks.update(id, patch)`, `tasks.create(companyId, data)`: the board API.
- `tasks.retry(task)`: the task page's Retry; returns whether a run started and,
  if not, why in words.
- `blockReasons.label(id)` / `blockReasons.description(reason)`: as the task rows.
- `AssigneePicker`: the upstream selector (agents, Me, No assignee).
- `icons`: the few icons that the plugin pages use (`Bot`, `ChevronRight`, `Hand` and `Target` since 1.15.0).

## Microvac UI decisions (since 1.1.0)

`decisions` in Microvac UI (`ui/src/microvac/ui-module/decisions.tsx`) gives a
page plugin what it needs to answer decisions without importing upstream files:

- `listAttention(companyId, query)`: one page of the attention feed.
- `foldObligations(items)`: folds obligation evidence into its lead card.
- `snooze(companyId, item, until)` / `wake(companyId, item)`: the upstream
  decision triage snooze (wake also lifts an Inbox snooze).
- `<AnswerForm item companyId currentUserId>`: the upstream answer form of the
  card's kind, in the compact answer-first layout.
- `<History companyId open onOpenChange>`: the upstream "Decision history" sheet.

## Bottom bar entries

The mobile bottom bar reads the `bottomBar` kernel service
(`ui/src/microvac/bottom-bar/registry.ts`):

- The upstream destinations have ids: `home`, `chat`, `new-task`, `tasks`,
  `agents`, `inbox`, `decisions` (badge: the `decisions` page count).
- A page plugin adds its own: `ctx.bottomBar.provide({ id, label, icon, to, slot })`
  (`slot` gives the badge through the count hook point; `useBadge` otherwise).
- The bundled `bottom-bar` plugin sets the instance layout from its `entries`
  setting (default `home, chat, new-task, tasks, decisions, inbox`); unknown ids
  are skipped. Without a layout (plugin disabled, or no known id) the upstream
  bar shows unchanged. A per-user choice comes later.

## Microvac UI

Client bundles `require("@microvac/ui")` and receive the facade in
`ui/src/microvac/ui-module/index.ts`: data access (API client, the host query
client hooks, selected company, viewer id, toasts), navigation, base
components, and the upstream page and interaction card wrapped untouched. Its
version is `MICROVAC_UI_VERSION` (SemVer; removing or changing an export is a
major bump).

A plugin declares the range it needs in `package.json`:

```json
{ "microvac": { "ui": "^1.0.0" } }
```

The bundle checks it before running. A page that cannot satisfy it does not
start the plugin, and the plugin settings screen shows why.

## Building a client face

```sh
pnpm microvac:build-client-plugin packages/<plugin>
```

`scripts/microvac/build-client-plugin.mjs` bundles `src/client.{tsx,ts,jsx,js}`
with esbuild into `lib/client.js`, in the page module loader's format. React,
ReactDOM, Cordis and Microvac UI stay external (the page provides one instance
of each), as do the package's `dsh.client.external` entries.
