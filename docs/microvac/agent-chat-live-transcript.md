# Live transcript in the agent chat

Design from the grill of 2026-12-08. Terms: `GLOSSARY.md` (Live transcript, Compact view / detailed view). Architecture: ADR 0029. Notes: `grill-notes-agent-chat-live-transcript.md`.

## Problem

In the agent chat (`/:prefix/chats/:agentRef`), while a Hermes agent works, the person sees only the « Working » pill. The thread already has a live transcript area (`TaskChatLiveTail` under `TaskChatRunnerHeader`, fed by `useLiveRunTranscripts`), but `hermes_local` sends nothing until the run ends, so the area stays empty.

## Change

### 1. Hermes adapter streams its steps (ADR 0029)

- `packages/adapters/hermes/src/server/execute.ts`: add `--format stream-json` to every `hermes chat` run. Read the session id, final answer, exit code, error and token usage from the `result` event; keep the text scraper as fallback when no `result` event arrives (older Hermes).
- `packages/adapters/hermes/src/ui/parse-stdout.ts`: parse JSON lines into transcript entries. `text` becomes assistant text (deltas, concatenated), `tool_use` a tool call (name, call id, input), `tool_result` its result (output, error flag, duration), `result` a usage entry. Non-JSON lines (adapter `[hermes]` preamble) keep today's handling.
- Run-level behaviour (comment posting, session resume, failure classification) must stay identical: the posted comment is the `result` text.

### 2. Compact / detailed toggle

- Shown in the header of the running turn (`TaskChatRunnerHeader`), next to the status pill, only while a run streams or settles.
- Two states. **Compact** (default) is today's rendering: pill plus one rolling activity row, history expandable by hand. **Detailed** expands every step: assistant text, every tool call with its input and result.
- Not remembered: every visit, and every new run, starts in compact.
- Same component in the agent chat and in the task thread: both get the toggle. It applies to the legacy tail (`TaskChatLiveTail`) used by Hermes, and to the native runner tail (`TaskChatRunnerTurn`) where it has an equivalent expansion.
- When the final answer is posted, the live transcript disappears as today; only the answer stays.
- UI text in English, through the existing i18n keys (`T("components.TaskChatThread.*")`).

## Out of scope

- Keeping the steps after the answer is posted.
- Thinking rows for Hermes (stream-json does not carry reasoning).
- The `hermes_gateway` adapter and MON-1233 (plugin bridge `useAgentRunWatch`).
- Any change to Hermes itself.

## Acceptance

- A `hermes_local` run in the agent chat shows its text and tool calls in the compact view while running, with no reload.
- The toggle switches to the detailed view and back; tool inputs and results are visible in the detailed view.
- Reloading the page, or starting the next run, shows the compact view.
- The same toggle works in a task thread.
- After the run ends, only the posted answer remains; the posted comment text, session resume (`--resume`) and failure handling match today's behaviour (adapter tests on recorded stream-json fixtures).
