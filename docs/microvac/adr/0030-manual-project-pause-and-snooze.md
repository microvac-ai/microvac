# 30. Manual project pause and project snooze

- Status: accepted
- Date: 2026-12-10
- Source: grill « pause manuelle d'un projet » (notes: `~/.hermes/handoffs/microvac-project-pause-grill-notes.md`)

## Context

A project already has `paused_at` and `pause_reason`, and the run dispatcher, the routine scheduler, task wake and checkout all refuse work on a paused project. Only the budget hard stop writes them. `PAUSE_REASONS` already holds `manual`, unused for projects. Antoine wants to stop a whole project, either until he resumes it or until a date (« nobody touches it for 6 months »).

## Decision

- Two actions on a project, distinct from its status: **Pause** (no date) and **Snooze** (resume date from shortcuts 1 week / 1, 3, 6 months, or a calendar date). Both write `paused_at`, `pause_reason = manual`, who paused, an optional note, and for Snooze a `resume_at`. The project status is untouched and unchanged on resume.
- Pausing offers a checkbox « stop the runs in progress », unchecked by default: by default running work finishes and nothing new starts.
- At `resume_at`, the **resume behaviour** applies: A resume and notify in the inbox (default, and Antoine's instance), B post a decision card « resume project X? » that waits for an answer however long, C resume silently. Company setting, overridable on each snooze. A date passed while the server was down is handled at startup.
- While paused: humans can create, comment and assign tasks; assigned agents wake only on resume. When a human creates or assigns a task in a paused project, a checkbox « reactivate the project » appears, unchecked by default; its default is a company setting. Agents can create tasks there, which wait; they cannot reactivate the project that way.
- Pending decisions of the project are hidden while it is paused and come back on resume; the reopen request card is not hidden.
- A task blocked by a task of a paused project shows on the Blocked page with the cause « blocked by project X, paused until <date> ».
- Sidebar: badge « Paused » / « Snooze · resumes <date> », project moved to the bottom of the list.
- Rights: the board, and agents holding a new permission `projects:pause`, granted by default to the CEO only. An agent may lift a pause set by an agent directly; to lift a pause set by a human it posts a **reopen request** card, and the project resumes when Antoine approves it.
- A manual pause wins over a budget pause: raising the budget does not lift it. Routines do not catch up missed firings on resume (current behaviour).

## Alternatives rejected

- A `paused` project status: it would lose the real status on resume and mix « where the project stands » with « may agents work on it ».
- One « Snooze » word for both: rejected by Antoine in favour of two named actions; decision snooze keeps its display-only meaning.
- Agents lifting a human pause freely: the CEO could wake the whole team on a project resting for 6 months, noticed only through spend.

## Consequences

- New column(s) on `projects` (`resume_at`, paused-by actor, note), a new permission key, two company settings, a timer that resumes due snoozes, and UI on the project page, sidebar, task creation and the Blocked page.
- Every place that today only labels the budget case (project page, sidebar, task interruption presentation) learns the manual case.
