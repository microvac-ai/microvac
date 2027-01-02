# 47. The macro view shows subjects

- Status: accepted
- Date: 2027-01-02
- Amends: ADR 0035 and ADR 0040 (content of the home page)
- Notes: `docs/microvac/grill-notes-human-control.md`

## Context

Antoine follows too many conversations, and asks several times a day where things are. The home page shows one line per project. Tasks are too small a unit, and a root task is not a subject: MON-2118 has its own root but continues MON-2093. Routines and automatic recoveries create roots too. Of 30 root tasks finished in 7 days, 3 were real requests.

## Decision

1. **One line per subject, grouped by goal.** The line shows the latest result and what waits for the person. The task tree stays below, for a closer look.
2. **The agent attaches a new task to a subject** and says so. The person corrects it in one action.
3. **Approvals are one queue, grouped by subject.** A notification is sent only for production down, a security hole or a deadline today.
4. **A block "since your last visit"** is at the top. The home page already stores this date.
5. **A subject can be set aside.** It stays visible, grey, at the bottom. Agents continue. There is no limit on the number of subjects.
6. **Routines and automatic recoveries** are visible in a separate area at the bottom.
7. **Hermes conversations attach to subjects too.** At work, a separate local version reads Claude Code. No data of the employer goes to the personal server.

8. **Each line shows a state and a progress bar** (added on 2027-01-02, after the first use). Text alone did not show what moves. The state has an icon, a color and a word; the bar counts the tasks of the subject. The page always opens on the subjects.

## Consequences

- A task needs an explicit link to its subject. `parentId` and `goalId` are not enough.
- The links to goals need a cleanup first: 43 of the 119 MonniTeam root tasks read have a goal, and no goal covers Microvac.
- Setting a subject aside is not a project pause (ADR 0030), which stops the work.

## How we know that it works

Antoine no longer asks "where are we". Starting point:

- Hermes: 4 clear requests of this kind from 2026-12-02 to 2027-01-01 (text search in the user messages of all profiles, read by hand; a request in other words can be missing).
- At work, with Claude Code: 3 or 4 times a day, as he says. Nobody has measured it.

So most of the problem is at work. The home page of Microvac alone cannot meet this criterion.
