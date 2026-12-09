# 24. Authentication is a settings screen over config.json

- Status: accepted
- Date: 2026-12-08

## Context

On 2026-12-08 the production instance (0.2.0-rc.28) showed "Assistant connections need an authenticated instance with a public HTTPS URL" on the Assistant connection (MCP) page, and no settings screen could show or change why. Assistant connections need three things: a public HTTPS URL (`PAPERCLIP_PUBLIC_URL` or `auth.publicBaseUrl`; without it `publicMcpConfig()` returns null and no MCP route is mounted), the `authenticated` deployment mode (`/api/mcp/setup` refuses `local_implicit`), and a real person as instance admin. These values live in `config.json` and can be overridden by environment variables. They are read once at start.

The config catalog (ADR 0013) already exposes `config.json` keys as `startup.*`, and the startup safety net (ADR 0014, slice 5) already rewrites `config.json`, restarts the server, and restores the previous file when the server does not come back or nobody keeps the change.

## Decision

- **Settings > Authentication** (`/company/settings/instance/authentication`) shows the deployment mode, exposure, public URL, sign-up, allowed hostnames and accounts, each with its source: `config.json`, an environment variable, the hosting runtime, or the default. It lists the assistant connection prerequisites, met or not, for the running server. It is for instance admins; the menu entry is hidden for others.
- It changes the deployment mode, the public URL and sign-up. A save is **one `config.json` change**: every key in one write, one restart under the startup safety net, one journal entry per key. The save is the human confirmation (a human instance admin on a board session only; never an agent).
- A value an **environment variable** sets is shown read-only, with the variable to change. The server refuses to write it (`409 auth_setting_env_managed`): `config.json` would not win at the next start.
- The server refuses what it would not start with, before it writes: a public exposure without a public URL (`422 auth_public_url_required`), `local_trusted` on a non-loopback bind (`422 auth_loopback_required`). It refuses a switch to `authenticated` with sign-up closed and no account (`409 auth_no_account`). A public URL is an HTTPS origin, or HTTP on a loopback host.
- Switching to `authenticated` while no real person is instance admin writes a **board claim challenge** next to `config.json` (`microvac-board-claim.json`, mode 0600). The next start adopts it once and deletes the file. The admin gets the claim path in the browser instead of reading it in the server log.
- The Assistant connection page links instance admins to the new screen when setup is unavailable.

## Consequences

- Allowed hostnames and exposure are shown but not edited here: they stay in `microvac configure` / the config tools. Switching back to `local_trusted` sets the exposure to private.
- The third prerequisite outside the product (a proxy that lets `/mcp*`, `/.well-known/*` and the OAuth endpoints through) cannot be checked by the server; the screen says so.
- A cloud-managed instance shows the state and edits nothing (`403 settings_operator_managed`).
- The board claim link is valid 24 hours, like the one in the log; a restart without a seed file creates a new challenge as before.
