# Decisions and blocked tasks

Design of the Decisions page, the answer-first card and the Blocked page (grill of 2026-12-02). Terms: `GLOSSARY.md`. Architecture: ADR 0009 (pages provided by plugins), ADR 0010 (Microvac UI module).

## Problem

The upstream Decisions page shows decisions, blocked chains, agent failures and recovery actions in one feed, puts triage controls (when to decide, queues, snooze, ask agent) before the answer, and on a phone the first answer button is below the fold. The same cards also appear in the Inbox, in the Questions isolated plugin and in the issue thread, in two languages.

## Surfaces after the change

| Surface | Shows | Provided by |
| --- | --- | --- |
| Decisions page (`/:prefix/decisions`) | Decisions only (see glossary): agent cards + native approvals (hire, budget, join request) | page plugin `native` (default) or `classic` |
| Issue thread | The same answer-first card where the agent asked | card slot, same plugins; upstream card as fallback |
| Blocked page (`/:prefix/blocked`) | Blocked tasks: status `blocked` and computed block reasons other than `awaiting_human_answer`, grouped by reason | page plugin `blocked` |
| Inbox | Unchanged (a task list); its Blocked tab stays | upstream |
| Questions isolated plugin | Unchanged, kept installed for comparison | `paperclip-questions` |

UI labels are available in English and French; card content is what agents write.

## Decisions page (native)

- **One list** of everything the user may answer: addressed to them, unassigned, or addressed to the company. Each card carries a "for you" or "anyone" marker. No tabs; a "Decision history" link stays.
- **Grouping** chosen on the page: subject (default, ADR 0047; cards without a subject last; not offered when the `home-overview` plugin is off, then project is the default), project (project colour and icon, cards without a project last), type, agent, attention category, response effort, none. The browser remembers the last choice. Category and multi-select response-effort filters combine and apply to open and snoozed decisions; a direct card link clears the filters when needed.
- **Response effort** estimates the person's effort from the request type and, for questions or item verdicts, the count. It is not model reasoning effort and is not stored. Quick, Medium and Deep estimates appear on every card; missing or invalid counts show Not estimated. Groups follow that order, then Not estimated.
- **Sort**: oldest first by default, toggle remembered.
- **Answer-first card**: title, question, recommended option highlighted, answer controls visible without scrolling on a 400 px phone; the agent's full context folded below ("Show context"). A question (ask, prompt, or a context panel without answer controls) longer than four lines folds with "Show more" / "Show less", so the controls follow it. Link to the issue.
- **Triage**: only Snooze (3 h, tomorrow 9:00, Monday 9:00, one week), in the card's "…" menu; snoozed cards sit in a collapsed section at the end with "Wake up". Same data as upstream decision triage.
- **Answer session**: answering sends at once (no undo, no delay), folds the card and opens the next one in place; a counter shows what is left; an empty state when none are left.
- **Keyboard (desktop)**: 1–9 pick an option, Enter sends, J/K next/previous card, S opens Snooze, ? shows the help. Hints are visible on the controls (kbd labels) and in a help panel; shortcuts are off while a text field has focus and hidden on touch devices.
- **Push**: clicking a notification opens `/:prefix/decisions?card=<kind>:<id>` with that card open; if it was answered meanwhile, a toast says so and the first open card opens.
- **Badge**: the sidebar and bottom-bar count is the active page plugin's count (hook point), so it always matches the page.

## Blocked page

- Listed in the sidebar under Decisions with its count (the page plugin gives the entry, ADR 0009), and offered to the bottom bar layout as `blocked` (not in the default).
- Groups: one per block reason (`agent_failed`, `blocked_by_child`, plugin-registered reasons), plus "Status: blocked" for tasks set to `blocked` without a computed reason. Each task shows its detail ("blocked by MON-965") and links to its issue. A task moved to `backlog` is excluded, even if a stale reason still clings to it (MON-1157).
- **Stuck vs waiting** (MON-1157): every task is also classified stuck (red "Stuck" badge, red left border, Agent Ops should act) or waiting (blue "Waiting" badge, blue left border, its blockers are already active work). Stuck: the task's own `agent_failed` (or a `blocked_by_child` whose leaf is `agent_failed`); or `blockerAttention.state` is not `covered` (chain stalled, blocker cancelled, unassigned); or a `blocked` task with no open blocker or `blockerAttention` at all. Waiting: `blockerAttention.state === "covered"` with no own failure, or `blocked_by_child` whose leaf awaits a human answer — its card says what it waits on ("waiting on MON-1148"). Within a group, stuck tasks sort first. The sidebar/header count (`stuckTotal`) is stuck tasks only, matching the upstream blue `in_queue` status glyph (`ui/src/lib/task-status-presentation.ts`) so the two views never contradict each other; the badge disappears instead of turning neutral when only waiting tasks remain.
- **Sort mode** (MON-1157): a segmented control in the header (same pattern as the notification position setting, MON-1161) switches between By type (default: grouped by reason, stuck tasks first in each group) and Chronological (one flat list, no groups, most recently updated task first — the per-card stuck/waiting color alone marks its type). The choice is saved to this browser's local storage, namespaced per company (`paperclip:microvac-blocked:sort-mode:<companyId>`), and survives a reload; with nothing saved, the page opens on By type.
- Actions per task: Retry run (`POST /issues/:id/retry`), Reassign (assignee picker), Unblock (status `blocked` → `todo`), and "Report to agent", which creates a subtask assigned to the agent set in the plugin config (`reportToAgentId`, the config key `plugins.blocked.config.reportToAgentId`, so the settings screen and the config tools can change it). When unset, the company's Daneel (ADR 0013) receives it; with neither, the action is hidden.

## Bottom bar (mobile)

Entries come from a registry that page plugins contribute to. V1: an instance default in the settings — Home, Chat, New Task, Tasks, Decisions, Inbox (Decisions replaces Agents). A per-user order and hide/show choice (MON-1202), same pattern as the left menu (MON-1197): saved to this browser for the account (`paperclip.coordinator.bottom-bar-order.v1:<userId>` / `paperclip.coordinator.hidden-bottom-bar.v1:<userId>`), edited from Settings (`BottomBarOrderSettings`), reorders and filters on top of the instance default or layout. Hiding is presentation-only (the route stays reachable) and never empties the bar — `MobileBottomNav` falls back to the full set if a personal choice would clear it.

## Delivery order

One PR to `rc` per step, the plugin base first:

1. Microvac UI module (ADR 0010) + client plugin build with esbuild + page slot registry with upstream fallback + count hook point.
2. Bottom bar registry + instance setting.
3. `classic` plugins (upstream Decisions page and card wrapped): no visible change, proves the base.
4. `native` Decisions page + answer-first card (Decisions and issue thread), answer session, keyboard.
5. `blocked` page plugin with its actions.
6. Push click opens the card.

## Proven

- A page plugin renders inside the host React tree (`<PageSlot>`, step 1) and uses its router, query client and company through Microvac UI.
- The upstream answer forms are reached through their existing exports (`decisions.AnswerForm` in Microvac UI, step 4); `IssueThreadInteractionCard.tsx` is unchanged.
- The Blocked page acts on tasks through Microvac UI (`tasks`, `AssigneePicker`, step 5): no upstream file is imported by the plugin.
- A push for a question carries the interaction id from the `awaiting_human_answer` reason (step 6), so the click opens its card without a lookup.

## Unproven

| Assumption | Why it matters | Blocks |
| --- | --- | --- |
| `paperclip-questions` keeps working beside the native page | Both use the attention feed and decision-triage | step 4 |
