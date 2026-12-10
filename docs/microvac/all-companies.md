# All companies mode

Decisions: grill of 2026-12-08, ADR 0026.

## Pieces

| Piece | Where |
| --- | --- |
| Reads across companies | `server/src/microvac/all-companies/` — `routes.ts` (`GET /api/microvac/all-companies/{issues,decisions,goals,dashboard}`), `merge.ts` (stable sort + page cut), `dispatch.ts` (internal read of an upstream route as the same person). |
| URL token, routing rules, remembered selection | `ui/src/microvac/all-companies/mode.ts` (`/ALL-COMPANIES`, `microvac.allCompaniesMode`). |
| Board outlet | `ui/src/microvac/all-companies/MicrovacCompanyOutlet.tsx`, mounted by `Layout.tsx` and `Layout.production.tsx`. |
| Mixed pages, company picker, item banner | `ui/src/microvac/all-companies/pages.tsx`. |
| Menu entry, company chip | `ui/src/microvac/all-companies/CompanyChip.tsx`, used by `SidebarCompanyMenu*.tsx`. |
| New task company | `ui/src/microvac/all-companies/AllCompaniesTaskCompanyPicker.tsx`, in `NewIssueDialog` context bar. |
| Texts | `microvac.allCompanies.*` in `ui/src/i18n/locales/*.json`. |

## Routing under `/ALL-COMPANIES`

| Path | Renders |
| --- | --- |
| `/`, `/dashboard` | Mixed dashboard |
| `/inbox/*` | Mixed inbox (tasks the person touched) |
| `/issues`, `/tasks` | Mixed tasks |
| `/decisions` | Mixed decisions |
| `/goals` | Goals grouped by company |
| `/issues/:id`, `/goals/:id` | Upstream item page, which moves to the item's company URL |
| anything else | Company picker |

The decisions feed accepts `includeDismissed=true` to include snoozed and dismissed attention items from each accessible company. The native Decisions page uses this option for its snoozed section; other callers retain the default filtering.

## Issue filters forwarded

`status`, `displayStatus`, `q`, `view`, `attention`, `assigneeUserId`, `assigneeAgentId`, `touchedByUserId`, `inboxArchive`, `inboxArchivedByUserId`, `unreadForUserId`, the `include*` flags, `originKind`, `updatedBefore`, plus `sortField` (`updated`|`created`), `sortDir`, `offset`, `limit` (≤ 200, `offset + limit` < 1000).
