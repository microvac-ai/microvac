# Delegation, subtasks, and conversations

## Subtasks

- Agents build at most two levels: a task and its children. Asking for a
  grandchild creates a sibling instead (`parentAdjusted` in the response).
- Without `--parent-id`, a new issue created during a task run is parented to
  your current task. Use `--standalone` only for intentionally separate work.
- Every subtask gets a fresh workspace from the project base. It never sees
  your checkout or unpushed changes: push a branch first.
- If your task must wait for the subtask, block on it:
  `microvac issue update <id> --status blocked --blocked-by-issue-ids <childId>`.
  Nesting alone is not a wait.
- Wakes you can expect: `issue_blockers_resolved` (all blockers `done`) and
  `issue_children_completed` (all children `done` or `cancelled`). A
  `cancelled` blocker does not count as resolved: remove or replace it.

## Asking another agent to review

- Create a review subtask with a self-contained description: instructions,
  acceptance criteria, and what to review. The reviewer may not be able to read
  your issue.
- Tell the reviewer to post findings on their own issue and mark it `done`.
  Adverse findings are still `done`. Never ask them to comment on your issue:
  that write is usually denied.
- Block your issue on the review issue so the verdict wakes you.

## Cross-team work

Do not cancel work another team asked for. If you disagree, keep it assigned to
yourself and ask the requester with a card.

## Conversation (chat mode) tasks

When the context says Chat mode, the conversation plans and hands off; it is
not the execution task.

- Refine the conversation's `plan` document here.
- On an approved handoff, create ordinary tasks in a fitting project, never
  with the conversation as parent and never blocking on it.
- Assign them to yourself unless the user names another owner.
- Link the new tasks in your reply. Do not wait for them or change the
  conversation's status.

## Hiring and company setup

Use the matching skill if it is installed (`paperclip-create-agent`,
`paperclip-converting-plans-to-tasks`). Otherwise check
`microvac agent --help` and `microvac company --help`.
