# 18. Task modes are open to plugins: base-mode inheritance plus mode hooks

- Status: accepted
- Date: 2026-12-04

## Context

Wayfinder runs today outside Microvac: the `wayfinder-paperclip` skill (company-os) tags tasks with `wayfinder:map|grilling|plan|research|task` labels and sets `workMode` (`standard`, `ask`, `planning`) by hand. Over the last 1,000 company tasks this produced 14 maps and 48 grilling cards, the last map on 2026-11-25; the plan was not visible in the cards (user complaint, 2026-10-20). Task routing (ADR 0016) left task types to their own plugin.

Upstream `workMode` is a closed enum (`standard | ask | planning | skill_test`, `packages/shared/src/constants.ts`) read by name in about 25 places of the server (heartbeat, runtime selection, task markdown, native runtime, recovery, plan review card).

## Decision

- **Plugins register task modes.** There is no separate "type" field: the mode is the task's kind (user decision, against a separate field).
- **Base mode inheritance**: each plugin mode declares a base mode (standard, Ask or Plan). Core checks go through one resolver returning the base mode, so the ~25 upstream checks change once, to call it.
- **Mode hooks**: on top of inheritance, a plugin mode may replace a core behaviour at named hook points (prompt section, liveness, end of run…). Hooks are optional.
- **Wayfinder plugin**: official, bundled, off by default. Modes: Wayfinder (parent, creates children), Grilling (base Ask, skill `grill-with-docs`), Research (base standard), Delivery (base standard). The Plan child uses the core Plan mode unchanged: plan document plus plan validation card.
- A Grilling task writes glossary, ADRs and specs into the repo as it goes and ends with a plan document validated by the core plan card, following Matt Pocock's skills.
- Who gets the children is a plugin setting: the parent's agent, nobody (task routing assigns), or a fixed agent per mode.
- The Wayfinder task has a **Map** tab; children show their mode as a badge in normal task lists.

## Consequences

- One upstream-touching change (the base-mode resolver and the enum opening); every later mode is plugin-only.
- Labels `wayfinder:*` and the company-os skill become redundant once the plugin is on; their migration is decided in the spec.
- ADR 0016's note "Wayfinder requests lose their deterministic route" is answered by the child assignment setting.
