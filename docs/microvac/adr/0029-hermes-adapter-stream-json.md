# 29. The Hermes adapter reads Hermes's stream-json output

- Status: accepted
- Date: 2026-12-08
- Source: grill « transcript live dans le chat agent » (`docs/microvac/agent-chat-live-transcript.md`)

## Context

The task thread and the agent chat already render a run's live transcript (`TaskChatLiveTail`, fed by `heartbeat.run.log` events). For `hermes_local` agents, the only adapter in use, the transcript stays empty until the run ends. The adapter starts `hermes chat -q … --source tool` in text mode, and Hermes, on a non-TTY, prints only the final answer and the session id. A real run log holds five `[hermes]` preamble lines, the answer and `session_id:`. The person in the chat sees « Working » and nothing else.

Hermes ships `--format stream-json`: newline-delimited JSON on stdout, flushed per event: `system/init` (model, session id), `text` (answer deltas, byte-exact when concatenated), `tool_use` (name, call id, input), `tool_result` (name, call id, output capped by Hermes, duration, error flag), `result` (session id, exit code, final text, tokens, duration, optional error). The session id is also written to stderr, as in quiet mode.

## Decision

The `hermes_local` adapter starts every run with `--format stream-json` and parses those events:

- its UI parser maps `text` to assistant transcript entries, `tool_use`/`tool_result` to tool calls with input and output, `result` to usage. Lines that are not JSON (the `[hermes]` preamble the adapter writes itself) keep today's handling;
- the server side takes the session id, final answer, exit code, error and token usage from the `result` event instead of scraping text output.

It applies to every run of the adapter, task runs included: the adapter does not know whether a run serves a chat.

## Consequences

- The agent chat and the task thread show text and tool activity while the run is still going, with no UI change needed to get data.
- Final-answer, session-id and usage extraction move to one structured event; the text scraper stays only as a fallback for a Hermes too old to know `--format`.
- Hermes does not emit reasoning in stream-json, so the transcript has no thinking rows for Hermes.
- Tool outputs arrive capped by Hermes; the run log grows by the size of the tool traffic.
- The change lives in the Microvac Hermes adapter (`packages/adapters/hermes`), not in Hermes.
