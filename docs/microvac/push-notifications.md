# Push notifications

Step 10 of the Cordis delivery (ADR 0006). A board user turns push
notifications on for a browser in **Profile settings**; the device is then
notified when an issue of one of the user's companies enters a block reason
that needs a human (`docs/microvac/block-reasons.md`).

## Plugin

Push is the built-in Cordis plugin `cordis:microvac/push-notifications`
(`server/src/microvac/push/`), listed in the default `microvac.yml` with id
`push-notifications`. Removing or disabling the entry turns push off: the
profile card disappears and the routes answer 409 `push_disabled`.

Config (editable on Settings > Plugins):

| Key | Default | Meaning |
| --- | --- | --- |
| `reasons` | empty | Comma-separated block reason ids that also notify. Empty: only an emergency notifies. Any id a plugin registers works (`agent_failed`, `blocked_by_child`, ...). |
| `subject` | empty | VAPID contact (`mailto:` or `https:`). Empty uses the origin of `PAPERCLIP_PUBLIC_URL` when it is HTTPS. |
| `sweepSeconds` | `0` | Seconds between two extra sweeps on a timer; `0` keeps an idle server quiet. |

## Emergencies

A notification is sent only for production down, a security hole or a deadline today (ADR 0047). An agent raises one with `microvac subject alert <task> --emergency <production_down|security_hole|deadline_today> --text "..."`. The `home-overview` plugin sends it to the company's subscribed board users, and does not send the same emergency of the same task again within 12 hours. Questions wait on the Decisions page. The plugins that have their own opt-in alerts (sales quotas, new versions) do not change.

## How a block reason notifies

Block reasons are derived, never stored, so the plugin watches them. A sweep
asks the block reason registry which open issues of a company have each
configured reason and compares the `(issue, reason)` pairs with the previous
sweep. A pair that appears notifies once; a pair that disappears and comes
back notifies again. The first sweep after start only records what is there,
so a restart does not replay old questions.

A sweep runs one second after a company live event (`activity.logged`,
`heartbeat.run.status`), and every `sweepSeconds` when set. Sweeps of one
company never overlap. While no browser is subscribed a sweep touches no
database: an idle server stays quiet. The first subscription sweeps every
company to record where it starts.

Recipients are the company's active user members (`company_memberships`) that
subscribed a browser. The payload is `{ title, body, url, tag }`: the issue
identifier and reason label, the issue title, a path, and a per-issue tag so a
newer notification replaces an older one. The path is the issue, except for a
question waiting on a human (`awaiting_human_answer`, inherited from a subtask
or not): then it is `/:prefix/decisions?card=issue_thread_interaction:<id>`,
the oldest pending question, which the native Decisions page opens (the
classic page shows the list).

## Delivery

`server/src/microvac/push/web-push.ts` implements Web Push on Node's crypto,
without a dependency: `aes128gcm` encryption (RFC 8291, tested against the RFC
example) and VAPID (RFC 8292). A push service answering 404 or 410 drops the
subscription. Redirects are never followed.

## Storage

`microvac-push.json`, next to `microvac.yml`, mode 0600: the VAPID key pair
(generated on first use) and the subscriptions with their user id. ADR 0006
named the instance secrets; Paperclip's secrets are company-scoped rows, and
the key pair is instance-wide, so a private file avoids a migration. Deleting
the file rotates the keys; browsers then subscribe again.

## API

All routes need a signed-in board user and act on that user's subscriptions.

- `GET /api/microvac/push?endpoint=` → `{ enabled, publicKey, reasons, subscribed }`.
- `POST /api/microvac/push/subscriptions` with `PushSubscription.toJSON()` → 201.
  The endpoint must be HTTPS on a public DNS name (no IP literal, no `localhost`,
  `.local`, `.internal`, `.home.arpa`); at most 20 devices per user.
- `DELETE /api/microvac/push/subscriptions` with `{ endpoint }` → 204.
- `POST /api/microvac/push/test` with `{ endpoint }` sends a test notification
  to the caller's own subscription.

## Browser

`ui/public/microvac-push-sw.js`, loaded by `sw.js` through `importScripts`,
shows the notification and, on click, focuses an open board tab on its path
(or opens one). Only same-site paths are opened. The service worker is
registered by the production build; iOS delivers Web Push only to the board
added to the Home Screen.
