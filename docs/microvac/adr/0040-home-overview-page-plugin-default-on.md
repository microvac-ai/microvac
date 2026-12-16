# 40. The macro overview home becomes a page plugin, enabled by default (revises ADR 0035)

- Status: accepted
- Date: 2026-12-16
- Revises: ADR 0035 (home-dashboard aggregation API, MON-1635, and the macro
  overview's shape, stay unchanged — only where the home page lives changes)

## Context

ADR 0035 deliberately kept the macro overview (the aggregation API,
`server/src/microvac/home-dashboard`, and its UI, `ui/src/microvac/home`) out
of the page-plugin mechanism: "the macro overview ships as its own later
piece of work (not this ADR's code); this ADR fixes its shape and ordering."
That later work (MON-1636) landed the macro overview hard-wired: a fixed
`App.tsx` route (`<Route path="home" element={<HomePage />} />`) and a fixed
`MicrovacCompanyOutlet.tsx` case for All-companies mode
(`case "home": return <AllCompaniesHomePage />;`), unrelated to the `dashboard`
page slot ADR 0035 built next to it.

MON-1837 ("sortir du cœur les fonctionnalités qui n'en sont pas en plugins
activables") asks every optional product feature, home included, to be an
activable plugin with the core keeping only generic extension points. Unlike
`dashboard`, the home page cannot simply go **off by default** the way
`@microvac/plugin-dashboard-classic` did (ADR 0035): it is the product's
default landing page today, and MON-1843 requires it enabled on a fresh
instance and recoverable on an existing one without data loss.

## Decision

- **`home` (and `home-all-companies`) become page slots** (ADR 0009/0010),
  exactly like `dashboard`. `@microvac/plugin-home-overview` (bundled,
  `BUNDLED_PLUGINS`) provides them with the untouched `HomePage` and
  `AllCompaniesHomePage` components (`upstream.HomePage`,
  `upstream.AllCompaniesHomePage`, Microvac UI 1.11), with no navigation
  entry (the home page is reached by the home redirect, not a sidebar link).
- **On by default, unlike `dashboard`**: the plugin is bundled *and* in
  `DEFAULT_ENTRIES` (`server/src/microvac/kernel/start.ts`), so a fresh
  instance ships with the macro overview as home, matching MON-1636's
  current behaviour. Settings > Plugins can turn it off.
- **Neither route ever 404s**: `App.tsx`'s `/home` route renders
  `<PageSlot slot="home" fallback={<Dashboard />} />`, and
  `MicrovacCompanyOutlet.tsx`'s All-companies `"home"` case renders
  `<PageSlot slot="home-all-companies" fallback={<AllCompaniesDashboardPage />} />`.
  The fallback in both cases is the existing default screen the home page
  itself replaced (ADR 0035): the classic Dashboard, single-company or
  All-companies. `useCompanyHomePath`'s home fallback keeps working whether
  or not the plugin is enabled.
- **The aggregation's data is unaffected by the plugin's state**: the
  server routes and service (`server/src/microvac/home-dashboard`) are
  untouched core code, mounted the same way `sales`' and `task-routing`'s
  routes are (directly in `app.ts`, not through a port) — they were already
  outside `server/src/routes`. Their data lives in the database
  (`user_company_preferences.home_last_visited_at`,
  `ai_account_quota_readings`, issues, projects), so turning the plugin off
  only removes the page; turning it back on reads the same rows, unchanged.
- **The core keeps only the generic extension point**: no direct import of
  `ui/src/microvac/home/*` from `ui/src/pages` (the plugin's `client.tsx`
  only imports `@microvac/ui`'s `upstream` facade, never the page modules
  themselves), matching the `dashboard-classic` precedent.

## Consequences

- Any instance, old or new, can reach `/home` or `/ALL-COMPANIES/home`
  directly or through the home redirect; only which page it shows (macro
  overview vs. classic Dashboard) depends on the plugin's state.
- A fresh instance keeps its current default: home is the macro overview,
  unlike `dashboard`, which still ships off. The two slots can diverge
  (home on, dashboard off) without either one 404ing.
- Disabling the plugin never loses data: the aggregation reads the same
  database rows whether or not a page shows them.
- A future change to the macro overview's shape or ordering is governed by
  ADR 0035's grilled decisions (unchanged by this ADR); only the
  packaging — page plugin vs. hard-wired route — changes here.
