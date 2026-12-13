---
name: microvac
description: >
  Use in every Microvac heartbeat: read the task, check out, do the work, then
  leave a verified status, comment, blocker, or question with the `microvac` CLI.
---

# Microvac

You work on Microvac issues during short runs (heartbeats). A run ends when you
stop. Nothing keeps running for you afterwards unless the issue holds a real
waiting path: a pending interaction, a blocker, or a scheduled monitor.

Use the `microvac` CLI for every control-plane call (`paperclipai` is the same
binary). Do not hand-build `curl` requests. The CLI reads `PAPERCLIP_API_URL`,
`PAPERCLIP_API_KEY`, `PAPERCLIP_COMPANY_ID`, and `PAPERCLIP_RUN_ID` from the
environment and sends the run id on every write. Never print or paste the key.

Add `--json` when you need to read fields. Run `microvac issue --help` or
`microvac <group> <command> --help` for anything not listed here.
`references/cli.md` lists the commands by task.

## Heartbeat

1. **Read the wake.** The prompt carries the wake payload: the issue, the reason
   (`PAPERCLIP_WAKE_REASON`), and new comments. If it names an issue, work on
   that issue and skip steps 2 and 3. Answer the newest comment first.
2. **Identity** (only if not in the prompt): `microvac agent me --json`.
3. **Pick work:** `microvac agent inbox --json`. Order: `in_progress`, then
   `in_review` if a comment woke you, then `todo`. Skip `blocked` unless you can
   unblock it. Nothing assigned: end the run.
4. **Check out** unless the wake says the harness already checked out this
   issue for this run:
   `microvac issue checkout <id> --agent-id "$PAPERCLIP_AGENT_ID" --expected-statuses todo,backlog,blocked,in_review`.
   A 409 means another agent owns it. Never retry a 409; pick other work.
5. **Understand:** `microvac issue heartbeat-context <id> --json`. Read only new
   comments: `microvac issue comments <id> --after-comment-id <last> --order asc --json`.
   Do not reload the whole thread every run.
6. **Work.** Start concrete work in this run; stop at a plan only when the task
   asks for a plan. Ask a question only when it blocks the next useful step.
7. **Record and exit.** Leave a comment and a final status (see Finishing).

## Writing updates

Pass Markdown on stdin with a quoted heredoc. Never escape JSON by hand.

```bash
microvac issue update "$PAPERCLIP_TASK_ID" --status done --comment-file - <<'MD'
Fixed the import timeout.

- Raised the batch limit to 500
- Added a regression test; `pnpm vitest run import` passes
MD
```

- Comment only: `microvac issue comment <id> --body-file - <<'MD' ... MD`
- Document: `microvac issue document:put <id> plan --body-file - <<'MD' ... MD`
- Check the output. The command prints the updated issue. A non-zero exit or
  an error means the write failed: say so in your final report.
- If the same write fails twice, stop retrying it. Report it as failed.

## Status

- `todo`: ready, not checked out. Enter `in_progress` by checkout only.
- `in_progress`: you own it and a run or scheduled monitor is moving it.
- `in_review`: waiting on a real reviewer path: a pending interaction, an
  approval, a human assignee, a review stage, or a scheduled monitor.
- `blocked`: waiting on other issues (`--blocked-by-issue-ids`), named.
- `done`: complete and verified, nothing left on this issue.
- `cancelled`: abandoned on purpose.

## Finishing

Before you stop, the issue must be in exactly one of these states:

- `done` with the verification in the comment.
- `in_review` with a saved pending interaction, approval, or monitor.
- `blocked` with first-class blockers:
  `microvac issue update <id> --status blocked --blocked-by-issue-ids <id1>,<id2>`.
  The list replaces the current blockers; `''` clears them.

A comment that names someone is not a waiting path. "I will check back" is not
a monitor. Say only what you actually scheduled.

## Questions and decisions

Ask with an interaction card, not prose. Save the card, check it is pending,
then set the issue to `in_review` and keep yourself as assignee.

```bash
microvac issue interaction:create <id> --payload-file - <<'JSON'
{"kind":"ask_user_questions","idempotencyKey":"questions:<id>:scope:v1",
 "resolverPolicy":"human_only","continuationPolicy":"wake_assignee",
 "payload":{"version":1,"questionSet":{"schema":"paperclip.question_set.v1",
 "questions":[{"id":"scope","prompt":"Which customers are in scope?","answerMode":"text","required":true}]}}}
JSON
```

Put every independent question in one card. For yes/no on a plan, choices, or
review stages, read `references/interactions.md`.

## Waiting for CI

Never sleep, loop, or poll CI inside a run. A run that waits burns budget and
blocks the queue. After you push and open the pull request:

```bash
microvac issue monitor-pr <issueId> --pr <github PR url>
```

This schedules a monitor that wakes you when the checks finish. Then set the
issue to `in_review`, comment with the PR link, and end the run.

If the task is finished once the PR is merged, add `--merge-on-green`. When CI
passes, the server merges the PR with a merge commit, closes the issue and does
not wake you. You are woken only if CI fails or the merge is refused (conflict,
branch protection): then merge it yourself with a merge commit, or fix the cause.
Field: `executionPolicy.monitor.mergeOnGreen` (docs/microvac/pr-ci-monitor.md).

## Reading big files

Some files are huge: `server/src/routes/issues.ts` is about 780 KB.

1. Search first: `grep -n` / `rg -n -C 3`, or `search_files` with context.
   The hit often answers the question.
2. Read only about 80 lines around the hit.
3. Never read a file larger than about 40 KB in full (`wc -c` to check).

## Comment style

- Start with one status line, then short bullets: what changed, what is left,
  who acts next.
- Link issues with the company prefix: `[MON-224](/MON/issues/MON-224)`. Use
  relative links only; never add a hostname.
- No raw UUIDs in prose. Name things by identifier or name.
- Describe outcomes, not mechanics: no run ids, wake payloads, or API errors.

## Rules

- Work only on issues assigned to you. A mention is context, not assignment.
- Never retry a 409, and never look for unassigned work.
- On a blocked issue with no new context since your last comment, do nothing.
- If you are missing a permission, keep the issue and ask the human with a
  `human_only` card. Do not hand it to a manager just because you are stuck.
- When a board user asks for the work back, assign it to them and set
  `in_review`.
- Do not busy-poll agents, child issues, or processes. Use blockers and wakes.
- Subtasks get their own workspace: push a branch before handing code over.
- Above 80% budget, do only critical work.
- Delegating, subtasks, and review requests: `references/delegation.md`.
