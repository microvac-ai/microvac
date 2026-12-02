# 3. Plugin trust levels and UI install

> Amended by [ADR 0011](0011-unified-plugin-marketplace-trust-levels.md): one-click install with a trust-level warning replaces the detailed review; removal, disabling and version changes move into the UI.

- Status: accepted
- Date: 2026-12-01

## Context

Cordis has no isolation: a Cordis plugin runs in the server with database, secrets and file access. DSH accepts this and relies on approvals (an August 2026 third-party audit calls its plugin code "without security design"; YAML config can execute code on load). Microvac instances may be internet-facing and multi-user.

## Decision

Two trust levels. **Cordis plugins** are trusted and in-process. They can be installed from the UI by the **instance admin only**, after an approval showing the exact pinned version, with npm install scripts blocked by default; a config switch disables UI install entirely. Unaudited third-party code goes through the **isolated plugin host** (worker process, granted capabilities).

## Consequences

- A non-admin account or a stolen non-admin session cannot get code execution through plugin install.
- A malicious plugin approved by the admin still owns the server; this is accepted, as in DSH.
- Full process isolation for arbitrary Cordis plugins is out of scope.
