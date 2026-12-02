# Page plugins

How a Microvac plugin provides a whole page, a navigation badge and its
client code. Decisions: [ADR 0009](adr/0009-pages-provided-by-plugins.md),
[ADR 0010](adr/0010-microvac-ui-module.md). The Decisions and Blocked pages
built on this are specified in [decisions.md](decisions.md).

## Page slots

A route whose page a plugin may provide renders `<PageSlot slot fallback>`
(`ui/src/microvac/pages/PageSlot.tsx`). Today: `decisions` (fallback: the
upstream `WhatNeedsMe` page). Its client plugin provides the page:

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
