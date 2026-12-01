# 2. Pin `@deepseek-ai/cordis` 4.2.0-alpha.2 and reuse the DSH browser packages

- Status: accepted
- Date: 2026-12-01

## Context

Two Cordis lines exist: upstream `cordis` (cordiverse, 4.0.0-rc.14, API broken as recently as 2026-11-30) and DeepSeek's vendored fork `@deepseek-ai/cordis` (4.1.0 stable, 4.2.0-alpha.2 next). DSH packages only load in the DeepSeek line. The browser packages Microvac wants (`dsh-client-modules`, `dsh-client-ui-slots`, `dsh-client-ui-renderer`, `dsh-client-store`, all MIT, 0.2.3-alpha.3) peer-depend on `~4.2.0-alpha.2`.

## Decision

Use `@deepseek-ai/cordis` **4.2.0-alpha.2** with `@deepseek-ai/cordis-plugin-loader` **1.2.0-alpha.2**, pinned to exact versions, and reuse the four DSH browser packages at exact versions. Write the Express web carrier and the admin install flow ourselves; do not use `dsh-plugin-manager` (it pulls 11 DSH agent-runtime packages). Every version bump is its own PR with tests.

## Consequences

- Keeps the door open to a native DSH agent adapter (e.g. `dsh-cordis`).
- The kernel is alpha: breaking changes are expected; exact pins and dedicated bump PRs contain them.
- Microvac is coupled to DeepSeek's release cadence, not cordiverse's.
