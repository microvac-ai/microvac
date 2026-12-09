# Sales

Bundled Microvac plugin `sales` (package `packages/microvac-sales`, `@microvac/plugin-sales`), off by default. Decision record: ADR 0022 (and company-os ADR 0027).

## Turning it on

    # microvac.yml
    - id: sales
      name: "@microvac/plugin-sales"

Then, per company, on the Sales page: products (Gumroad id, goal, page URL, UTM prefix) and quotas (ElevenLabs characters, sales agent runs and its id, alert ratio). Secrets go into the company vault, through a masked secret card: `GUMROAD_ACCESS_TOKEN`, `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`, `YOUTUBE_CLIENT_JSON`, `YOUTUBE_REFRESH_TOKEN`. The page lists which are present, never their value.

## API (company-scoped)

| Route | Who | What |
| --- | --- | --- |
| `GET /api/companies/:id/sales` (`?refresh=1`) | company access | Products, quotas, mandates, latest publications, Gumroad summary (`unconfigured`, `error` or `ok`), secrets present. |
| `PUT …/sales/settings` | board | Products and quotas. |
| `POST …/sales/mandates` | board or agent | Draft mandate (budget always 0 €). |
| `POST …/sales/mandates/:mid/submit` `{ issueId }` | board or agent | Posts the validation decision card on that issue. |
| `POST …/sales/mandates/:mid/end` | board | Ends a mandate. |
| `POST …/sales/quotas/elevenlabs` `{ characters }` | board or agent | Reserves characters before a voice generation; 409 beyond the quota. |
| `POST …/sales/publications` | board or agent | The publication tool: `{ mandateId, channel, contentId, text, title?, videoAssetId?, langs? }`. Answers `{ published: true, publication }` or `{ published: false, code, reason, interactionId? }`. |

Refusal codes: `no_active_mandate`, `channel_not_allowed`, `already_published`, `weekly_volume_exceeded`, `quota_exceeded`, `calibration_verdict_required` (a verdict card was opened: wait for it), `calibration_pending`, `calibration_rejected`.

All the routes answer 404 while the plugin is off. Every mutation is in the activity log.
