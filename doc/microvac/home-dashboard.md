# Microvac home dashboard (MON-1635)

Status: implemented (API, MON-1635; UI, MON-1636). Since MON-1843, the UI
(`ui/src/microvac/home`) is served through the `home` / `home-all-companies`
page slots by the bundled, default-on `@microvac/plugin-home-overview`
plugin (`docs/microvac/page-plugins.md`, ADR 0040, revising ADR 0035); this
API and its data are untouched by the plugin's on/off state.


## Decisions (grill of 2026-12-12, Antoine — confirmed)

1. Role: macro piloting across every company and every agent. Not a chat, not
   the Coordinator.
2. Becomes the **home page** (replaces the Dashboard), inside one company and
   in "All companies" mode (`/ALL-COMPANIES`, ADR 0026,
   `docs/microvac/all-companies.md`).
3. Visual base: mock-up A "priority column"
   (`sketches/001-colonne-priorites/`, out of git).
4. Order: Decisions counter + Blocked counter (links, no list) at the top,
   then the **progress table** (delivered first: merged PRs + latest release
   over 7 days, read from the project workspace's GitHub repo; "—" with no
   repo), then closed(7d)/open/blocked counts, then the **"what happened"**
   summary (closed tasks) for the chosen period.
5. Grouping: Project (default), Agent, or Goal. Goals with no project still
   render, with empty counts.
6. All-companies mode: one block per company, its rows underneath.
7. Summary period: since my last visit (default), 24h, or 7 days. The last
   visit is stored per person and updated when they leave the home view.
8. Cost/quota: only an alert when a provider quota reaches 80% (existing quota
   data, no new collection).
9. Clicking a row goes to the project/agent/goal page. Mobile: same column,
   Open/Blocked columns hidden when narrow (UI concern, MON-1636+).

Excluded from this view: decision/blocked lists, detailed costs, chat.

The classic navigation and Coordinator's More menu offer separate Home (`/home`)
and classic Dashboard (`/dashboard`) links. The routes stay available when the
corresponding page plugin is disabled, using their existing fallbacks.

## API contract

Shared types: `packages/shared/src/microvac/home-dashboard.ts`
(`HomeDashboardResult`, `HomeDashboardRow`, `HomeDashboardDelivery`,
`HomeDashboardQuotaAlert`, `AllCompaniesHomeDashboardResult`).

### `GET /api/companies/:companyId/home-dashboard?groupBy=project|agent|goal&since=last_visit|24h|7d`

One company's home aggregation:
`{ companyId, counts: { pendingDecisions, blockedTasks }, groupBy, rows[], since,
sinceFrom, closedTasksSince, lastVisit: { previous }, quotaAlert }`.

Each row: `{ kind, id, name, delivery: { repoAvailable, mergedPrCount7d,
latestRelease, githubUnavailable }, closed7d, open, inProgress, blocked,
lastActivityAt }`.

A GitHub outage, rate limit or missing credential never breaks the page: the
row still returns with `delivery.githubUnavailable: true` (UI renders "—").
Only a project with no linked workspace repository reports
`delivery.repoAvailable: false`.

`pendingDecisions` reuses `sidebarBadgeService(db).get(companyId).approvals`.
`blockedTasks` counts issues with `status = 'blocked'`. The quota alert reuses
the existing `ai_account_quota_readings` collected by
`server/src/services/ai-connection-quota-collector.ts`, fixed at an 80%
threshold (decision #8; independent from the configurable `quota_percent`
budget policy used elsewhere for hard-stops).

### `PUT /api/companies/:companyId/home-dashboard/visit`

Records that the signed-in person just left this company's home view
(`user_company_preferences.home_last_visited_at`). No body; `204` on success.

### `GET /api/microvac/all-companies/home-dashboard?groupBy=...&since=...`

Wraps the per-company read for every accessible, non-archived company (ADR
0026): `{ items: [{ ...HomeDashboardResult, companyName, companyIssuePrefix,
companyLogoUrl }] }`. One company's read failing fails the whole response (the
existing `readEach` contract), so a transient GitHub outage inside one
company's delivery read must not raise an HTTP error — it degrades to
`githubUnavailable` instead.

### All-companies last visit

The "All companies" home has no single owning company, so its last-visit
timestamp is instance-wide by person, stored next to the other personal
workspace preferences
(`user_workspace_preferences.all_companies_home_last_visited_at`,
`rules/company-scope-exceptions.mdc`). Read via
`GET /api/workspace-preferences/me`, written via
`PUT /api/companies/:companyId/workspace-preferences/me` with
`{ allCompaniesHomeLastVisitedAt }` (a company id is still required to supply
the write's audit context, per the existing exception).

## Tests

- `server/src/microvac/home-dashboard/github-delivery.test.ts`: repo-url
  parsing, no-repo short-circuit, GitHub outage degrades to `githubUnavailable`
  without throwing, successful merged-PR/release read, missing release is not
  an outage.
- `server/src/microvac/home-dashboard/service.test.ts` (embedded Postgres):
  goals with no project still produce an empty row, a project with no repo
  reports `repoAvailable: false`, a fresh company has zero counts and no quota
  alert, recording then reading back a visit.
- `server/src/microvac/all-companies/routes.test.ts`: the all-companies
  dashboard read attaches company metadata and forwards `groupBy`/`since`.
- `server/src/__tests__/workspace-preferences*.test.ts`: updated for the new
  `allCompaniesHomeLastVisitedAt` field end-to-end (route + service).

## Not yet implemented

The UI (home page replacing the Dashboard, the priority-column mock-up, mobile
behavior) is out of scope for this ticket (vue macro 1/2 = API only) and is
tracked for MON-1636+.
## Why `home-dashboard` and not `dashboard`

The first cut answered on `/companies/:companyId/dashboard`, the path of the
classic `DashboardSummary` (`server/src/routes/dashboard.ts`). Mounted first,
it shadowed the classic summary: the classic Dashboard page crashed on
`budgets.activeIncidents`, and the all-companies Dashboard and
`microvac dashboard` read the wrong shape. The home aggregation now has its own
path; `/microvac/all-companies/dashboard` reads the classic summaries again and
`/microvac/all-companies/home-dashboard` wraps the home aggregation.
`server/src/microvac/home-dashboard/routes.test.ts` guards the split.

## Subjects

The plugin `home-overview` owns the subjects of a company (ADR 0048). Its routes are below `/api/companies/:companyId/home-overview`:

| Route | Who | What |
|---|---|---|
| `GET /subjects` | Member or agent | The subjects, and the links to the root tasks that the caller can read |
| `POST /subjects` | Person or agent | Creates a subject: `{ title, goalId? }` |
| `PATCH /subjects/:subjectId` | Person | Changes `title`, `goalId` or `state` (`active`, `set_aside`, `closed`) |
| `GET /tasks/:taskId/subject` | Member or agent | The subject of the root of the task, and who chose it |
| `PUT /tasks/:taskId/subject` | Person or agent | Links the root of the task: `{ subjectId }`, or `null` for no subject |
| `PUT /tasks/:taskId/result` | Person or agent | Keeps the latest result of the root of the task: `{ text }`, one or two sentences |
| `POST /tasks/:taskId/alert` | Person or agent | Notifies the board of an emergency: `{ emergency, text }` (`docs/microvac/push-notifications.md`) |
| `GET /overview?since=` | Member or agent | What the home page shows: results since the date, subjects, tasks without a subject, routines and recoveries |
| `GET /subjects/:subjectId/tasks` | Member or agent | The task tree of a subject |
| `GET /task-subjects?taskIds=` | Member or agent | The subject of each task, for 100 tasks at most |

An agent that tries to change the choice of a person gets a 409 with the code `person_chose`.

When an agent wakes for a task whose root has no choice yet, its prompt asks it to attach the task (`microvac subject list`, `create`, `attach`). Roots that a routine or an automatic recovery made are not concerned. Microvac then says the choice on the root task. A person can correct it in the Subject menu of the task page, and agents keep that correction.

### The view by subject

The home page always opens on "Subject" (ADR 0047); it does not keep the last grouping. The host page (`ui/src/microvac/home/`) keeps the groupings and the period, and gives the count of blocked tasks. The plugin gives it the view, as the `SubjectsView` property. Without the plugin, the page shows the table by project.

Each subject has a state, with one icon, one color and one word. The colors are those of the task statuses. The first rule that applies gives the state:

| State | Rule |
| --- | --- |
| Needs you (amber) | A decision waits for the person. "Moving" is added when work goes on at the same time |
| Moving (blue) | An agent works on the subject now, or a task is in progress or in review |
| Blocked (red) | A task is blocked, and nothing moves |
| Done (green) | Every task is done |
| Idle (neutral) | All other subjects |

In a goal, the order is: needs you, blocked, moving, idle, done. The bar of a subject shows the part of its tasks in each status. It counts the full tree of each linked root, without the cancelled tasks and without the tasks that the reader cannot read.

The results are the sentences that agents write with `microvac subject result`; the prompt of a request asks for them. A count of tasks does not replace a result: the bar says how far the work is, the sentence says what it gave. The view counts every decision that waits for the person. The `pendingDecisions` counter of the other groupings has approvals only.
