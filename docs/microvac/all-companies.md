# All companies mode

Decisions: grill of 2026-12-08, ADR 0026.

## Pieces

| Piece | Where |
| --- | --- |
| Reads across companies | `server/src/microvac/all-companies/` — `routes.ts` (`GET /api/microvac/all-companies/{issues,decisions,goals,dashboard}`), `merge.ts` (stable sort + page cut), `dispatch.ts` (internal read of an upstream route as the same person). |
| URL token, routing rules, remembered selection | `ui/src/microvac/all-companies/mode.ts` (`/ALL-COMPANIES`, `microvac.allCompaniesMode`). |
| Board outlet | `ui/src/microvac/all-companies/MicrovacCompanyOutlet.tsx`, mounted by `Layout.tsx` and `Layout.production.tsx`. |
| Mixed pages, company picker, item banner | `ui/src/microvac/all-companies/pages.tsx`. |
| Inbox across companies | The real Inbox (`ui/src/pages/Inbox.tsx`) under `InboxCompanyScopeProvider` (`ui/src/hooks/useInboxCompanyScope.tsx`); per-company reads in `ui/src/hooks/useCompanyQueries.ts`. |
| Menu entry, company chip | `ui/src/microvac/all-companies/CompanyChip.tsx`, used by `SidebarCompanyMenu*.tsx`. |
| New task company | `ui/src/microvac/all-companies/AllCompaniesTaskCompanyPicker.tsx`, in `NewIssueDialog` context bar. |
| Texts | `microvac.allCompanies.*` in `ui/src/i18n/locales/*.json`. |

## Routing under `/ALL-COMPANIES`

| Path | Renders |
| --- | --- |
| `/`, `/dashboard` | Mixed dashboard |
| `/inbox/*` | The real Inbox over every accessible company (see below) |
| `/issues`, `/tasks` | Mixed tasks |
| `/decisions` | Mixed decisions |
| `/goals` | Goals grouped by company |
| `/issues/:id`, `/goals/:id` | Upstream item page, which moves to the item's company URL |
| anything else | Company picker |

The decisions feed accepts `includeDismissed=true` to include snoozed and dismissed attention items from each accessible company. The native Decisions page uses this option for its snoozed section; other callers retain the default filtering.

## Inbox across companies

`/ALL-COMPANIES/inbox/*` renders the same Inbox as a company, with its tabs, sorting, filters and actions. It reads the non-archived companies of the company menu, which the server lists only when the person can open them.

- Each source is read once per company, under the same query key as in that company's Inbox, then merged before the usual sort. A company's cache, invalidations and live events therefore stay its own.
- Only the selected company has a live connection; the others refresh their reads every 30 seconds.
- A company that fails or refuses a read leaves the others listed, and the Inbox names it with a retry.
- Each row shows its company chip, and the Inbox can group by company. Actions (approve, reject, retry, archive, mark read, dismiss) call and invalidate the company that owns the row; its links open that company.
- View preferences are kept apart from every company's own Inbox. Dashboard alerts and chat preloading stay in the company Inbox.

## Issue filters forwarded

`status`, `displayStatus`, `q`, `view`, `attention`, `assigneeUserId`, `assigneeAgentId`, `touchedByUserId`, `inboxArchive`, `inboxArchivedByUserId`, `unreadForUserId`, the `include*` flags, `originKind`, `updatedBefore`, plus `sortField` (`updated`|`created`), `sortDir`, `offset`, `limit` (≤ 200, `offset + limit` < 1000).
