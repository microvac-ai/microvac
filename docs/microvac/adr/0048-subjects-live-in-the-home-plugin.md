# 48. Subjects live in the home plugin

- Status: accepted
- Date: 2027-01-02
- Applies: ADR 0044 (data of a plugin), ADR 0047 (one line per subject)

## Context

ADR 0047 needs a subject, and an explicit link between a task and its subject. No core table has this. ADR 0044 says that everything outside the core is a plugin, and that a plugin keeps its own data. Subjects are not in the list of the core.

## Decision

1. **The plugin `home-overview` owns subjects.** It already owns the home page and runs by default. A new plugin would have the same users and the same life.
2. **The data is in the state of the plugin** (`corePort`), one state for each company. There is no new table and no migration. Deleting the data of the plugin deletes the subjects, never a task.
3. **Only a root task has a link.** A child follows the subject of its root. An attachment asked for a child goes to its root.
4. **The choice of a person wins.** The link records who made it. After a person chose, also when the choice is "no subject", an agent cannot change it.
5. **Only a person closes a subject, sets it aside, renames it or changes its goal.** An agent can create a subject and attach a task.
6. **The core gives one new read to plugin routes:** the root of a task. It uses the rights of the caller. A subject whose tasks are all hidden from the caller is hidden too.

## Consequences

- A company that switches the plugin off loses the subjects from view and keeps the data.
- The state is one file, read in memory. This is enough for thousands of root tasks. If it is not, the plugin can move to its own tables without a change to its routes.
- The link to a deleted task stays in the state. The core does not tell a deleted task from a hidden one, so a subject whose tasks are all deleted is hidden too.
- A subject without a link is visible to every member of the company.
- An agent writes the title of a subject, and the members who can read one of its tasks see it. A title must not repeat the content of a private task.
