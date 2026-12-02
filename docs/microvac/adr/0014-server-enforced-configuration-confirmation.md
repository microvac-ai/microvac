# 14. Risky configuration changes wait for a human answer enforced by the server

- Status: accepted
- Date: 2026-12-02
- Relates to: ADR 0011 (trust levels shown before an install), ADR 0013 (config tools)

## Context

With ADR 0013 an LLM can change Microvac. An LLM can forget to ask, or be steered by text it reads in an issue. The admin also wants to confirm from where he works (Hermes Desktop) without opening Microvac.

Measured 2026-12-02: Hermes supports MCP form elicitation and shows it as a Desktop card whose answer goes to the MCP server only, never to the model (`tools/mcp_elicitation_form.py`). Microvac's MCP endpoint (`server/src/routes/public-mcp.ts`) is stateless with JSON responses, so it cannot send a request to the client today. The MCP specification forbids asking for secrets through form elicitation, and Hermes declines the URL mode meant for that. Microvac already has confirmation cards on issues and push notifications for issues awaiting a human.

## Decision

- **Risk classes, decided by the server.** Each catalog key and action has a class. Risky: installing or updating code (plugins, core), setting or clearing a secret, removing, disabling, editing `config.json`, and any change to Daneel's own guardrails (delegation mode, startup safety net, risk classes). Everything else is reversible and applies at once, journaled.
- **Configuration confirmation.** A risky change is stored as pending and applied only after a human answer. The server asks where the human is: an MCP elicitation card when the calling client supports it (Hermes Desktop), otherwise a Microvac confirmation card with a push notification. The LLM never sees or answers it. An install card shows the trust level and, for community and custom code, the ADR 0011 acknowledgement. Microvac's MCP endpoint moves to stateful streaming sessions to carry elicitation.
- **Secrets never pass through the LLM.** Setting a secret answers with a link to the field in Microvac, where the admin pastes it. A secret vault fillable from cards is a later design.
- **Delegated requests.** A request that does not come straight from the instance admin (an issue assigned by an agent, an agent comment, text in an issue) is handled per the instance's delegation mode: confirm every write (default), refuse and point to the admin, or execute like a direct request.
- **Startup safety net.** After a `config.json` change and restart, the admin has a confirmation window (default 15 minutes) to say access still works; without an answer, or if the server fails to start, Microvac restores the previous file and restarts. The window is a setting and can be turned off.

## Consequences

- MCP sessions become stateful: session storage, expiry and reconnection are new code paths on the MCP endpoint.
- A client without elicitation support (or a phone) gets the Microvac card instead; confirming from Hermes Desktop depends on Hermes keeping its form-elicitation support.
- Turning the delegation mode to "execute" or the safety net off removes a guard; both changes are themselves risky and need a confirmation.
- The admin's production instance runs without the startup safety net by his choice (SSH and Hermes can repair it); other instances keep the default.
