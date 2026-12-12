# 26. All companies mode

- Status: accepted
- Date: 2026-12-08
- Source: grill du 2026-12-08

## Context

A person who belongs to several companies (the reference instance runs Monolith, Engawa, Nefald…) has to switch company to see what waits for them in each one. The decisions, the inbox and the tasks of the other companies stay invisible until they switch. Every board URL carries one company prefix (`/MON/issues`), and the ~96 upstream routes `/companies/:companyId/...` read one company each. Microvac merges upstream regularly, so the change must stay out of upstream files as much as possible.

## Decision

- **An entry « All companies »** (« Toutes les companies ») at the top of the company menu (`SidebarCompanyMenu`, both the streamlined and the production layout; the upstream `CompanySwitcher` is not mounted anywhere).
- **URL token `/ALL-COMPANIES/...`**: the mode lives under one reserved board prefix. A company prefix holds letters only (`deriveIssuePrefixBase`), so the hyphen keeps the token from ever naming a real company. The upstream router, links and prefix helpers carry it as any other prefix; the only upstream edits are the layout's unknown-prefix check and its outlet (`MicrovacCompanyOutlet`).
- **Pages v1**, mixed across companies, one company chip (company icon + task prefix) per row: Dashboard (totals + one line per company), Inbox (tasks the person touched, as the « Mine » tab), Tasks, Decisions, Goals (grouped by company). Lists reuse `IssueRow`, `GoalTree`, `MetricCard`, `EmptyState`.
- **Server-side reads** in `server/src/microvac/all-companies/`: `GET /api/microvac/all-companies/{issues,decisions,goals,dashboard}`. Board people only (an agent key never spans companies). The companies read are the person's memberships (`hasCompanyAccess`), archived companies left out. Each company is read **through its own upstream route**, as the same person (internal `light-my-request` dispatch), so its company check, filters and privacy rules still apply and no upstream route changes.
- **Sort and pagination across companies**: for a page `offset, limit`, each company returns its first `offset + limit + 1` rows in the requested order; the server merges them with a stable comparator (timestamp, then id) and cuts the page. This is exactly the page of one global list: no gap, no duplicate. The window is capped at 1000 rows (the upstream task list cap). A company failure fails the whole read except for Decisions: its response includes `failedCompanies` (id, name, prefix), omits all cards from each failed company, and the page warns that the list is incomplete and offers retry.
- **Remembered selection**: stored in the browser (`localStorage`, `microvac.allCompaniesMode`). Opening the app (`/`) goes back to `/ALL-COMPANIES/<home>` when it was the last choice.
- **Items of a company**: from an All companies list, a task or a goal opens at its company URL (`/MON/issues/MON-12`); the menu keeps « All companies » and a line above the page names the item's company. A section page reached from there inside the app (a sidebar link) goes back under the token; a section page opened directly (bookmark, typed URL) is a company choice and leaves the mode.
- **Company-only pages** (Agents, Projects, Routines, Settings, Apps, every page not listed above) render a company picker under the token; picking a company opens the same page in it and leaves the mode.
- **New task**: in the mode, the new task form shows a company picker, started on the company selected last; changing it changes that selection, so the next task starts there too.

## Alternatives rejected

- **A query parameter on a company URL** (`/MON/issues?all=1`): the menu, breadcrumbs and links would show one company while the page shows all of them, and every upstream link drops the parameter.
- **A global route outside the board** (`/all/issues`): needs a second layout and a copy of the sidebar, a large upstream diff.
- **Reading every company in the browser**: no correct pagination across companies, N requests per page, and the access rule would live in the client.
- **New SQL queries across companies**: duplicates the upstream list logic (filters, privacy, read state) and drifts at each upstream merge.

## Consequences

- `rules/company-scope-exceptions.mdc` lists the all-companies reads as an instance-wide exception.
- A page of N companies costs N upstream reads (sequential, the upstream task list limits concurrent reads per person); deep pages read up to 1000 rows per company.
- The mixed pages are simpler than the company pages: no filters, grouping or bulk actions in v1. The Decisions list shows the cards and links to their task; answering a card happens on the task.
- The remembered selection is per browser, not per account.
