# 35. Dashboard as an off-by-default page plugin; the macro overview home

- Status: accepted
- Date: 2026-12-14

## Context

The classic Dashboard (`ui/src/pages/Dashboard.tsx`) was hard-wired: a fixed
sidebar entry (`Sidebar.tsx`) and a fixed route (`App.tsx`), always present,
unrelated to the page-plugin mechanism (ADR 0009) already used by
`decisions`, `blocked`, `sales` and `archify`. MON-1634 frees the home slot
for a macro overview of all companies and agents (grilled with Antoine on
2026-12-12), and needs the Dashboard to stop being a fixture so a new
instance can ship without it while an existing instance keeps it reachable.

## Decision

- **`dashboard` becomes a page slot** (ADR 0009/0010). `@microvac/plugin-dashboard-classic`
  (bundled, `BUNDLED_PLUGINS`) provides it with the untouched Dashboard
  component (`upstream.Dashboard`, Microvac UI 1.10) and a `navigation` entry
  (`icons.LayoutDashboard`, `/dashboard`), exactly as `sales` does.
- **Off by default**: the plugin is bundled but not in `DEFAULT_ENTRIES`
  (`server/src/microvac/kernel/start.ts`), so a fresh instance has no
  Dashboard sidebar entry. Settings > Plugins re-enables it; an existing
  instance that already has it in `microvac.yml` keeps it unchanged.
- **The route never 404s**: `App.tsx`'s `/dashboard` route renders
  `<PageSlot slot="dashboard" fallback={<Dashboard />} />` — the same
  Dashboard component as the fallback, so direct navigation and
  `useCompanyHomePath`'s dashboard fallback work whether or not the plugin
  is enabled. Only the sidebar entry (`ClassicSidebarNavigation`) is gated
  on `usePageOccupant("dashboard")`.
- **The freed home is a macro overview**, not a page plugin (it is the new
  default home, not an optional extra): pilots all companies and agents;
  replaces the Dashboard as home both inside a company and in
  All-companies mode (`/ALL-COMPANIES`, ADR 0026). Visual base: sketch A
  "colonne par priorités" (`sketches/001-colonne-priorites/`, local, not
  committed). Order: Decisions/Blocked counters (link only, no list), then
  a per-project (default)/agent/objective progress table — delivered first
  (merged PRs + last release over 7 days, read from the project's GitHub
  repo; "—" without one), then closed (7d)/open/blocked tasks, then a
  "what happened" summary over a chosen window (since last visit —
  default, 24h, 7 days; last-visit timestamp kept per user, updated on
  leaving the home). All-companies mode: one block per company. A row
  click opens the project/agent/objective page; mobile keeps the same
  columns but hides Open/Blocked when narrow. Quota: a single alert at 80%
  of an existing provider quota, no detailed costs. Excluded: decision or
  blocked lists on the home, detailed costs, chat.

## Consequences

- Any instance, old or new, can reach `/dashboard` directly or through a
  bookmark; only its discoverability (sidebar entry) depends on the
  plugin.
- The macro overview ships as its own later piece of work (not this ADR's
  code): this ADR fixes its shape and ordering so that work does not
  re-litigate the grilled decisions.
- A future removal of the classic Dashboard only needs to drop the plugin
  from `BUNDLED_PLUGINS` and the `PageSlot` fallback; no sidebar or
  router change.
