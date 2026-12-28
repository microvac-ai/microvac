# 22. Sales plugin: mandates, guard in code, quotas, Gumroad attribution

- Status: accepted. ADR 0044 replaces "transport in the server": the plugin now holds its routes and uses `corePort`.
- Date: 2026-12-06

## Context

company-os ADR 0027 delegates the sales of the studio's products (first Engawa) to an agent: the business analyst writes and publishes marketing content inside a campaign mandate a human validated, with no ad budget and capped tool spend. Gumroad is the merchant of record. Nothing in Microvac held products, sales, mandates or publication rights; a prompt alone could not stop an agent from posting outside its mandate.

## Decision

- **Generic, multi-product plugin** `sales` (`@microvac/plugin-sales`), bundled, off by default. A product is a Gumroad product id, a Microvac goal, a page URL and a UTM prefix; only Engawa is configured at first.
- **Domain in the plugin, transport in the server** (as task routing, ADR 0016): the plugin opens the server's `salesPort` in its own context through the kernel's `microvacPorts` registry (MON-1837: the port runs only while the plugin does, no separate built-in row) and builds its desk over it (private state file `microvac-sales.json`, vault, decision cards, run counts, assets, system comments, push) and serves it back; the routes `…/companies/:id/sales/*` answer 404 while the plugin is off. The server never imports the plugin.
- **Mandate**: product, target, offer, channels (`bluesky`, `youtube` Shorts in wave 1), tone, maximum per channel per week, budget fixed at 0 €. A draft becomes active only when a human accepts its native decision card (`request_confirmation`, system actor `sales`); a refusal or any other settlement rejects it.
- **Calibration batch**: the first campaign of a product carries `calibration`; each of its first 5 contents goes through its own verdict card before publication.
- **Mandate guard in code**: `POST …/sales/publications` is the only publication path. It refuses, with a readable code and reason, when the mandate is missing or not active, the channel is outside it, the weekly volume is reached, the content was already published, a quota is exhausted, or the calibration verdict is missing, pending or negative. Every publication and every refusal is in the activity log; a publication is journaled with its campaign, channel, URL and UTM-tracked link.
- **Quotas**: ElevenLabs ≤ 30 000 characters/month (reserved through `…/sales/quotas/elevenlabs`), sales agent runs ≤ 80/month (counted from heartbeat runs). At 80 % one alert per quota per month: a system comment on the active mandates' issues and a Microvac push to the board. Beyond, the tools refuse.
- **Attribution**: sales are read from Gumroad `GET /v2/sales` and grouped per product, channel (`utm_source`, then referrer) and campaign (`utm_campaign`), with refunds. Without `GUMROAD_ACCESS_TOKEN` the page shows an explicit empty state.
- **Secrets only from the company vault** by name (`GUMROAD_ACCESS_TOKEN`, `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`, `YOUTUBE_CLIENT_JSON`, `YOUTUBE_REFRESH_TOKEN`), asked through masked secret cards (ADR 0019). Provider errors name the service and status, never a value.

## Consequences

- The publication rights of an agent are a server decision, testable without network (every provider call takes an injected `fetch`).
- Adding a channel is a provider function plus an enum value; adding a product is a settings row.
- Content generation (texts, voice, video) stays with the agent; the plugin only reserves quota, guards and publishes.
- Not covered: ad spend, other channels, automatic goal milestones (the goal is linked, its milestones are tracked by the analyst).
