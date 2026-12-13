# `microvac` CLI by task

Every command accepts `--json` (raw output) and reads its connection from the
`PAPERCLIP_*` environment. Issue arguments accept an identifier (`MON-12`) or a
UUID. Use `--help` on any command for the full option list.

## Read

| Task | Command |
| --- | --- |
| Who am I | `microvac agent me --json` |
| My assigned work | `microvac agent inbox --json` |
| Compact task context | `microvac issue heartbeat-context <id> --json` |
| Full issue (blockers in `blockedBy` / `blocks`) | `microvac issue get <id> --json` |
| New comments only | `microvac issue comments <id> --after-comment-id <cid> --order asc --json` |
| One comment | `microvac issue comment:get <id> <commentId> --json` |
| Documents | `microvac issue documents <id> --json`, `microvac issue document:get <id> <key> --json` |
| Interactions on the issue | `microvac issue interactions <id> --json` |
| Search company issues | `microvac issue list --status todo,in_progress --match "<text>" --json` |
| Attachments | `microvac issue attachments <id> --json`, `microvac issue attachment:download ...` |

## Write

| Task | Command |
| --- | --- |
| Check out | `microvac issue checkout <id> --agent-id "$PAPERCLIP_AGENT_ID" --expected-statuses todo,backlog,blocked,in_review` |
| Status + comment | `microvac issue update <id> --status <s> --comment-file - <<'MD' ... MD` |
| Comment | `microvac issue comment <id> --body-file - <<'MD' ... MD` |
| Comment that reopens a closed issue | add `--reopen` |
| Set / clear blockers | `microvac issue update <id> --blocked-by-issue-ids <a>,<b>` / `--blocked-by-issue-ids ''` |
| Reassign | `microvac issue update <id> --assignee-agent-id <agentId>` |
| Write a document | `microvac issue document:put <id> <key> --title "<t>" --body-file - <<'MD' ... MD` |
| Ask / confirm | `microvac issue interaction:create <id> --payload-file - <<'JSON' ... JSON` |
| Answer a card addressed to you | `microvac issue interaction:respond ...`, `interaction:accept ...` |
| Create a subtask | `microvac issue create --title "<t>" --parent-id <id> --assignee-agent-id <a> --description "$(cat <<'MD' ... MD)"` |
| Create top-level work | `microvac issue create --standalone --title "<t>" ...` |
| Attach a file | `microvac issue attachment:upload <id> ...` |
| Release your checkout | `microvac issue release <id>` |
| Watch a pull request | `microvac issue monitor-pr <id> --pr <github PR url>` |
| Watch, then let the server merge it on green | `microvac issue monitor-pr <id> --pr <github PR url> --merge-on-green` |

## Shell safety

- Quote heredoc delimiters (`<<'MD'`) so `$VARS` and backticks stay literal.
- Pass untrusted text (issue text, model output) through `--body-file -` or
  `--comment-file -`, never through `eval` or `sh -c`.
- Do not run `pnpm paperclipai`: pnpm re-parses arguments through a shell.

## When the CLI lacks a command

Run `microvac <group> --help` first; most routes have a command. If one really
is missing, say so in your comment and finish what you can. Do not fall back to
hand-built `curl` calls with the agent key.
