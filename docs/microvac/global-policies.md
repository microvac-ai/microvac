# Global policies

Status: server state, journal and CI guard delivered (MON-1656, slice 1 of
MON-1611). Prompt injection is slice 2: delivered for the shared ACPX adapter
path (claude-local/codex-local/kimi-local/gemini-local via ACP), for the
Hermes adapter (`packages/adapters/hermes/src/server/execute.ts` and
`src/gateway/server/execute.ts`, MON-1691), for the codex-local and
claude-local inline CLI execution paths (MON-1708), for cursor-local and
cursor-cloud (MON-1705), for grok-local and opencode-local (MON-1706), and
for pi-local and openclaw-gateway (MON-1707). Every adapter is now wired; the
Settings page is the only later slice. Until it ships, a policy switch
changes only its server guard and the wired adapters' prompt, and only
through the API below.

A global policy is a rule for every agent of every company on the instance.
One switch per policy turns on both its prompt block and, when the policy has
one, its server guard. Both read the same state, so they can never disagree.

## Catalog

The catalog is code (`server/src/microvac/global-policies/catalog.ts`); the
instance stores only the state of each policy.

| Id | Title | Enforcement | Default |
| --- | --- | --- | --- |
| `ci-script-monitor` | CI watched by a script | `server`: [the CI guard](pr-ci-monitor.md) refuses an agent `external_service` monitor that names CI (422) | on |

`enforcement` is `server` when a guard refuses the forbidden action, and
`guidance` when the policy is prompt text only.

## State and journal

- Kept in `microvac-global-policies.json`, a private file (mode 0600) next to
  `microvac.yml`, like the other Microvac instance stores (ADR 0033).
- A policy never switched has its catalog default. With no file, or a file that
  cannot be read, every policy keeps its default: the CI guard stays on.
  Switches over an unreadable file are refused (409 `global_policies_unreadable`)
  so they cannot overwrite the journal.
- A switch writes the new state and its journal entry in one atomic file
  replacement: both are saved or neither is. Switches run one after the other.
  `revision` increases by one at each switch; a request that sends
  `expectedRevision` is refused (409 `global_policies_revision_mismatch`) if
  another switch happened meanwhile.
- A journal entry records the policy, the new and previous state, the actor
  (`user` or `agent` with its id), the date and the revision. Numbers increase
  and are never reused; the newest 5000 entries are kept.
- Each switch is also written to the activity log of every company
  (`microvac.global_policy.switched`, entity `microvac_global_policy`).
- A request to the current state changes nothing and journals nothing.

## API

Every route requires an instance admin (403 otherwise, agents included). The
types live in `packages/shared/src/microvac/global-policies.ts`.

- `GET /api/microvac/global-policies` returns `MicrovacGlobalPolicies`:
  `{ revision, policies: [{ id, title, instructions, enforcement, defaultEnabled, enabled, changedAt, changedBy }] }`.
  `changedAt` and `changedBy` are null until the first switch.
- `PATCH /api/microvac/global-policies/:policyId` with
  `{ enabled: boolean, expectedRevision?: number }` returns
  `MicrovacGlobalPolicySwitchResult`: `{ changed, revision, policy, change }`.
  404 for an unknown policy, 400 for an invalid body, 409 for a stale revision
  or an unreadable file.
- `GET /api/microvac/global-policies/changes?limit=&before=` returns
  `{ changes: MicrovacGlobalPolicyChange[] }`, newest first; `before` pages to
  older entries (limit 1 to 500, default 50).
- All three answer 409 `global_policies_unavailable` on a server started
  without the Microvac kernel.

## Contracts for the next slices

- **Prompt injection.** Delivered for the shared ACPX engine path (claude-local,
  codex-local, kimi-local, gemini-local via ACP), for Hermes (MON-1691), for
  codex-local and claude-local's own inline CLI execution path (MON-1708), for
  cursor-local and cursor-cloud (MON-1705), for grok-local and opencode-local
  (MON-1706), and for pi-local and openclaw-gateway (MON-1707):
  `activeMicrovacGlobalPoliciesPromptBlock()`
  (`packages/shared/src/microvac/global-policies.ts`) is an in-process registry —
  `mountGlobalPolicies` registers the live store as its source, so every adapter
  module in the same server process reads the same switches without importing
  server-internal code. `packages/adapter-utils/src/acpx-engine/execute.ts`
  prepends the block first in `joinPromptSections`, before the agent
  instructions, on every turn including a resumed one (the reminder MON-1568
  needed applies every wake, not only on a fresh session).
  `packages/adapters/hermes/src/server/execute.ts` (`buildPrompt`'s
  `joinPromptSections` array), `src/gateway/server/execute.ts` (the
  `buildInput` `lines` array), `packages/adapters/codex-local/src/server/execute.ts`,
  `packages/adapters/claude-local/src/server/execute.ts`,
  `packages/adapters/cursor-local/src/server/execute.ts`,
  `packages/adapters/cursor-cloud/src/server/execute.ts`,
  `packages/adapters/grok-local/src/server/execute.ts` and
  `packages/adapters/opencode-local/src/server/execute.ts` each do the same,
  prepending the block first in their own `joinPromptSections`-equivalent
  array. `packages/adapters/pi-local/src/server/execute.ts`
  prepends it the same way in the final `userPrompt` joinPromptSections array
  (the Pi CLI's user prompt); `packages/adapters/openclaw-gateway/src/server/execute.ts`
  prepends it in the `message` joinPromptSections array sent to the gateway.
  Every adapter now carries the prepend; a new adapter wires the same way,
  calling `activeMicrovacGlobalPoliciesPromptBlock()` first in its own
  `joinPromptSections`-equivalent array.
- **Settings.** Use the three routes above. Send the `revision` read with the
  list as `expectedRevision`, and reload on 409. The token weight of each block
  is computed from `instructions`; the page shows `enforcement` as "enforced by
  the server" or "guidance only".
- **A new guard.** Add the policy to the catalog and to
  `MICROVAC_GLOBAL_POLICY_IDS`, and read `isGlobalPolicyEnabled(id)` inside
  the guard itself, so every caller shares one switch (see
  `assertAgentCiWaitUsesScriptMonitor`).
