# 11. One Plugins page, one marketplace, eight trust levels

- Status: accepted
- Date: 2026-12-02
- Amends: ADR 0003 (review before install), ADR 0007 (settings screen layout)

## Context

The UI said "plugin" on four screens: the upstream connector catalog in the sidebar, Settings > System plugins (isolated plugins), Settings > Adapters, and Settings > Cordis plugins. The instance admin wants to fetch many plugins from a marketplace, whatever runs them underneath, and to reuse the DSH ecosystem: 7,513 npm packages in the public DSH index (format 1, measured 2026-12-02), most of which target DSH's chat GUI and agent loop rather than a control plane.

ADR 0003 required a detailed review (exact version, integrity, install scripts) before each install. A marketplace of thousands of community packages makes that review the bottleneck.

## Decision

- **Connectors.** The upstream sidebar "Plugins" catalog connects accounts and installs no code: Microvac labels it "Connectors" (rewritten at build time, upstream files untouched).
- **One page.** Settings > Plugins (path and page key stay `instance/cordis-plugins`, so operator-managed settings keep working) has two tabs, Installed and Marketplace, for the instance admin only. Installed lists Microvac plugins, isolated plugins and npm adapters together, each with a provenance badge; built-in plugins appear read-only. The "System plugins" menu entry goes away; its upstream detail page still configures an isolated plugin. The Adapters page stays as it is (it also hides built-in adapters from agent menus): installing an adapter from the marketplace is a deliberate duplicate.
- **Lifecycle in the UI.** Disable/enable, remove (entry and npm package, or just disable), and change version with automatic rollback to the previous version when the new one fails to start.
- **Marketplace sources.** An admin-editable list. Enabled by default: npm search `keywords:microvac-plugin`, the bundled Paperclip distribution catalog, npm `keywords:paperclip-plugin`, npm `keywords:paperclip-adapter`, and the DSH index (`https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`). Any format-1 index can be added.
- **Compatibility.** For DSH entries the server crawls the index in the background (rate-limited), reads each package's `dsh.client.inject` and `@deepseek-ai/*` peers, compares them with the services Microvac provides, and caches the result per name@version; later passes only read new or updated versions. Incompatible entries are hidden by default; unchecked ones show "compatibility unknown".
- **One-click install with a trust warning.** Every install, update and marketplace pick opens a popup stating the trust level. Eight levels: internal (shipped with Microvac), official Microvac (scope `@microvac` **and** npm provenance from `github.com/microvac-ai`), official DSH (scope `@deepseek-ai`), official Paperclip (scope `@paperclipai`), Microvac community, DSH community, Paperclip community, custom (typed by hand or from an added source). Internal and official levels confirm with Install/Cancel; community and custom require ticking "This code gets full server rights" (or "the rights listed below" for an isolated plugin).
- **Kept without asking a click:** npm install scripts blocked by default, exact versions, and for Microvac plugins the integrity reviewed in the popup is re-checked by the server before installing.

## Consequences

- A stolen admin session can install community code in two clicks; ADR 0003 asked for a longer review. The trust level and the checkbox are the remaining guard.
- Isolated plugins and adapters go through upstream install routes, which take a version but no integrity: their integrity is not pinned between popup and install.
- The DSH crawl costs about 7,500 registry requests on first start, then a few per refresh, on a server capped at 1 GB of heap (current deployment).
- Most DSH plugins stay hidden as incompatible; running them belongs to a future DSH adapter (agents running inside DSH), out of scope here.
