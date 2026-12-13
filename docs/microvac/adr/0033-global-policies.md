# 33. Global policies: one switch, file-backed state and journal

- Status: accepted
- Date: 2026-12-13
- Source: MON-1611 (global policies in Settings), MON-1656 (slice 1: state, journal, CI guard)

## Context

Rules such as "CI is watched by a script" (MON-1568) live in prompts that agents can ignore, and in a server guard that was always on. Antoine decided a global policy layer: one switch per policy, for all agents of all companies, that turns on both the prompt block and its server guard, every switch journaled with who and when.

## Decision

- The catalog of policies is code; the instance stores only each policy's state. A policy never switched has its catalog default; `ci-script-monitor` is on by default, so behaviour is unchanged until an admin switches it off.
- State and journal live in one private JSON file next to `microvac.yml` (`microvac-global-policies.json`, 0600), like the other Microvac instance stores (ADR 0013). A switch replaces the file atomically with the new state and its journal entry, so they cannot diverge. Switches are serialized in the process and carry an optional `expectedRevision` for optimistic concurrency.
- Guards read the state synchronously from memory, inside the guard function, so every write path calling the guard shares the switch. An unreadable file keeps the defaults (guards on) and refuses switches.
- Only an instance admin reads or switches policies; each switch is also written to every company's activity log.

## Alternatives rejected

- Database tables: a guard on five write paths would need an async read or a cache in each, and the fork keeps instance settings out of the upstream schema.
- Fields in `instance_settings.general`: that would change the upstream settings schema and give the journal no atomic link to the state.
- A parameter set by each caller of the guard: five callers could disagree.

## Consequences

- One server process owns the file; a multi-process deployment would need another store.
- The injection and Settings slices read the same store (docs/microvac/global-policies.md).
