# Daneel: Microvac configures itself on request

Design from the grill of 2026-12-02. Terms: `GLOSSARY.md`. Architecture: ADR 0013 (Daneel, catalog, config tools, journal), ADR 0014 (risk classes and server-enforced confirmation).

## Problem

Changing Microvac means knowing which screen, which plugin, which flag. The admin wants to say what he wants, to Microvac or to Hermes, and have it done, like Hermes configures itself. Upstream's Board Concierge runs Claude outside the agent system with every right and knows nothing about Microvac plugins or settings.

## Who and what (v1)

- **Who asks:** the instance admin only. Other humans, limited to their company, come later.
- **What Daneel may change:** company data (agents, projects, routines, skills, connectors) through the existing company APIs; instance settings and experimental flags; Microvac plugins (config, enable/disable, install/update/remove from the marketplace); the instance startup file `config.json`; core updates once ADR 0012 lands. Never Microvac's code: that becomes an issue.
- **Where you ask:** agent chat with Daneel, an issue assigned to Daneel, or any MCP client connected to Microvac (Hermes Desktop). Chat itself is not the focus; a future chat plugin may replace upstream's.

## Pieces

| Piece | Behaviour |
| --- | --- |
| Daneel agent | A company agent recorded by the bundled, toggleable plugin `@microvac/plugin-daneel` (ADR 0013; extracted from the kernel to a plugin in MON-1839 — the registry itself still cannot take a hook point, so a kernel `daneelPort` service holds it). One per company, added by an instance admin from Settings > Plugins > Guardrails; the plugin itself has its own on/off row in Settings > Plugins, on by default. Default adapter `hermes_local`; any adapter allowed. Instructions = Daneel skill (how to use the config tools, risk rules, when to file a code issue). Default target of "Report to agent" on the Blocked page. |
| Configuration catalog | Server service. Sources: Microvac plugin schemas, a Microvac descriptor file for instance settings and experimental flags (descriptions taken from the UI labels), `config.json` keys. Each key: id, scope, type, description, current value (secrets as set/unset), risk class, optional plugin skill. Unknown keys are listed without description. |
| Config tools | `describe(query?)`, `read(keys)`, `set(key, value)`, `undo(changeNumber)`. One server service, two faces: tools for agent runs holding **Configure Microvac**, and tools on the MCP endpoint for an authenticated human session. Every UI save goes through the same service. |
| Configure Microvac | New instance-wide permission, held by Daneel by default, grantable by the admin to other agents (the config skill is attached with it). Granted only from the UI by a human. |
| Configuration journal | Table of numbered changes: key, before, after (secrets: set/cleared only), actor (user, agent, MCP session), origin (direct or delegated), confirmation id, time. Undo writes a new entry. UI: list with Undo on Settings; tools: `undo`. Scope: instance settings, plugins, `config.json`. |
| Risk classes | Risky: install/update code, set/clear a secret, remove, disable, edit `config.json`, change a guardrail (delegation mode, safety net, risk classes). Reversible: everything else. Decided by the server, not the LLM. |
| Configuration confirmation | Pending change stored server-side. Asked as an MCP elicitation card when the caller supports it, otherwise as a confirmation card on the run's issue (or a standing Daneel issue for MCP calls) with a push notification. Expires after 24 h. Install cards show the trust level and the ADR 0011 acknowledgement. |
| Secrets | `set` on a secret key returns a link to the field in Microvac; the value never goes through the LLM. |
| Delegation mode | Daneel plugin setting, values `confirm` (default), `refuse`, `execute`. Applies to delegated requests: issue assigned or commented by an agent, or any run not woken by the admin. |
| Startup safety net | Microvac policy setting `microvac.confirmWindowMinutes` (ADR 0014 notes, slice 5), default 15, `0` = off. After a `config.json` change the server restarts through a supervised process; without a confirmation in the window, or if the server fails to start, the previous file is restored and the server restarted. |
| MCP endpoint | Moves to stateful streaming sessions so the server can send elicitation requests. Hermes connects over loopback (`http://127.0.0.1:3100/mcp`) after a device login, so its calls are the admin's. |
| Upstream chat | Experimental flag `enableConferenceRoomChat` set to false by default; `board-chat.ts` untouched. |

## Delivery order

One branch and PR per slice, each merged into `rc` with green CI before the next.

1. Catalog + journal + config tools as a server service and REST routes; settings screen saves through it.
2. Permission **Configure Microvac**, risk classes, confirmation cards (Microvac side), delegation mode, secrets link.
3. Daneel plugin: built-in agent hook point, skill, `codeChangeAssignee`, Conference Room flag off.
4. MCP: config tools on the endpoint, stateful sessions, elicitation with fallback to the Microvac card.
5. `config.json` keys in the catalog + supervised restart + startup safety net.

## Unproven assumptions

| Assumption | Why it matters | Blocks |
| --- | --- | --- |
| The run context tells reliably whether a Daneel run was woken by the admin or by an agent | Delegation mode depends on it | Slice 2 (proven: the run's wake request records its requester, ADR 0014 notes) |
| The built-in agent registry takes a hook point | Daneel as a built-in agent | Slice 3 (disproven: the registry is read synchronously; Daneel is a plugin-recorded company agent, ADR 0013 notes) |
| Hermes' form elicitation works over Microvac's streaming HTTP transport (only tested with other servers) | Confirming from Hermes Desktop | Slice 4 (proven with Hermes' Python MCP SDK, ADR 0014 notes) |
| A device-login MCP session over loopback authenticates as the admin, not as `local_implicit` | Journal actor, confirmation routing | Slice 4 (proven for `authenticated` instances: the grant holds the signed-in user; a `local_trusted` instance cannot consent to MCP at all, ADR 0014 notes) |
| Upstream settings routes can be routed through the catalog with hook points only | Journal completeness without editing upstream files | Slice 1 |
| A supervised restart process can outlive the server, as ADR 0012's update path does | Startup safety net | Slice 5 (proven under systemd with a transient unit and with a detached process, ADR 0014 notes) |
| The built-in agent registry accepts a definition from a hook point without a migration | Daneel provisioning | Slice 3 |

## Guardrails for the implementation

- Upstream files only get hook points (`GLOSSARY.md`, Hook point). Microvac code lives in `server/src/microvac/`, `packages/microvac-*`, `ui/src/microvac/`.
- Do not restart, reconfigure or deploy the production instance (`paperclipai.service`, `~/.paperclip/instances/default`); tests run on a throwaway instance.
- Do not write to `~/.paperclip/instances/default/config.json` or `microvac.yml`.
- No secret in code, tests or logs; request bodies on config routes stay out of HTTP logs.
- No Playwright artefacts in CI.
- ADR 0012 belongs to the `docs/core-updates` branch; this work uses 0013 and 0014.

## Out of scope

- Other humans and company-scoped self-service.
- ~~Secret vault fillable from cards.~~ Decided 2026-12-04: see `secret-requests.md` (ADR 0019).
- Replacing the chat with a chat plugin.
- Daneel writing or loading code.

## After delivery (admin's instance, by hand)

- Set the startup safety net to off (`microvac.confirmWindowMinutes` = 0, in Settings or through Daneel).
- Connect Hermes Desktop to Microvac's MCP endpoint (device login in the browser, consent with "allow configuration"). This needs the instance in `authenticated` mode with `PAPERCLIP_PUBLIC_URL` set; a `local_trusted` instance refuses MCP consent.
