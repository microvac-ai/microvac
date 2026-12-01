# 6. PWA with push notifications

- Status: accepted
- Date: 2026-12-01

## Context

Paperclip is already a PWA: `ui/public/site.webmanifest` (standalone) and `ui/public/sw.js`, which caches app assets, serves an offline page and never caches `/api`. Microvac adds client plugins loaded dynamically under `/plugins` (ADR 0004) and computed block reasons (ADR 0005, step 8).

## Decision

Microvac stays an installable PWA and, later, adds push notifications:

- Rebrand step: manifest name, icons and theme become Microvac (brand constant).
- Browser kernel step: the service worker treats `/plugins` bundles by revision so an updated client plugin is never served stale; HMR bypasses the cache.
- After block reasons ship: Web Push (VAPID) notifies the user when an issue enters a block reason that needs them (`awaiting_human_answer` first). Push is a Cordis plugin that listens to block-reason changes; which reasons notify is part of its config schema.

Offline reading of issues is out of scope.

## Consequences

- Push needs a subscription store and a VAPID key pair in the instance secrets.
- iOS only delivers Web Push to PWAs added to the home screen.
