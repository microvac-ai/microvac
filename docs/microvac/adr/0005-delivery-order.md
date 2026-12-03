# 5. Delivery order

- Status: accepted
- Date: 2026-12-01

## Context

Choosing kernel-first means none of the three requested changes can ship before two kernels exist.

## Decision

One PR to `rc` per step, TDD, green CI, merged without squash:

1. Setup (CI, README, credits, upstream sync)
2. Rebrand (`@microvac` rewritten at publish time, source keeps `@paperclipai`)
3. Server kernel + legacy plugin + isolated plugin host
4. Browser kernel with dynamic client plugins + single slot registry
5. Change 1: unassigned default (`issue-defaults` plugin)
6. Settings screen generated from config schemas
7. Change 2: run settings per issue + run settings catalog; the whole Hermes adapter package (`hermes_local` + `hermes_gateway`) becomes the first extracted Cordis plugin and honours effort (`--reasoning`)
8. Change 3: block reasons registry with the three default reasons, filters and parent explanation
9. Plugin install from the UI (instance admin, ADR 0003)
10. Push notifications for block reasons (ADR 0006); PWA rebrand and plugin-aware service worker ride steps 2 and 4

## Consequences

- First user-visible change lands at step 5.
- The handoff `microvac-lot1` (isolated modules without Cordis) is superseded.
