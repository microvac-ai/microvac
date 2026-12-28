# 43. Independent from Paperclip, with standard quality gates

- Status: accepted
- Date: 2026-12-26
- Amends: ADR 0001 (upstream merges and hook points)

## Context

Microvac merged Paperclip fixes, so upstream files could only receive small hook points and could not move. The server kept a flat `server/src/services/` folder with more than 1100 files, and agents put new code anywhere. The module rules existed in a home-made script that CI never ran.

## Decision

- Microvac no longer merges Paperclip. Every file is ours: it can be edited, moved or deleted.
- Code is organised by feature in `server/src/modules/<feature>/`, with `domain/`, `application/` and `adapters/` when the feature has real business rules. Old code moves when a change touches it, plus one feature per PR in a regular batch.
- Standard tools enforce the rules: dependency-cruiser for imports, ESLint with the Sonar plugin for code, jscpd for duplication, Semgrep for security. They replace `check-module-boundaries.mjs` and `check-agent-lifecycle-boundaries.mjs`.
- `pnpm check` is the only entry point: agents, the pre-push hook and CI run it.
- A new rule starts in analysis. Antoine approves its promotion to blocking, and each exception.

## Consequences

- Paperclip security fixes no longer arrive by merge. Someone must watch them and port them by hand.
- Internal names (`@paperclipai/*`, `PAPERCLIP_*`) stay: renaming them has a cost and no user benefit today.
