# Installing Microvac plugins from the UI

Implements ADR 0003 and ADR 0011. Settings > Plugins (the Microvac plugin page, `instance/cordis-plugins`) has two tabs for the instance admin: **Installed** and **Marketplace** (`?tab=marketplace`). The Marketplace tab holds the search, the sources and the manual "Install a plugin" card.

## Flow

1. The admin enters an npm package name and an **exact** version (`1.2.3`;
   no range, tag, URL or path).
2. `POST /api/microvac/plugins/install/preview` reads the registry with
   `npm view` and shows the description, the `dist.integrity`, and the npm
   install scripts the package declares (`preinstall`, `install`,
   `postinstall`, `prepare`), and the trust level (see below).
3. Below the official levels, the admin ticks "This code gets full server
   rights". "Approve and install" sends the reviewed integrity to
   `POST /api/microvac/plugins/install`. The server reads the registry again
   and refuses (409) if the integrity changed, then runs
   `npm install <name>@<version> --save-exact --ignore-scripts` in the
   directory of `microvac.yml`, appends an entry to `microvac.yml` and starts
   it. No restart.
4. The activity log of every company records `microvac.plugin.installed` with
   the package, version and integrity.

The package goes to the `node_modules` next to `microvac.yml`. The installer
creates a private `package.json` there if none exists: the Cordis loader
resolves the entries of `microvac.yml` from that directory's package scope.
Bundled `@microvac/*` plugins still resolve from the server.

A package already listed in the file is refused (409): change its version
from its detail page instead.

## Trust level

The preview states one of the ADR 0011 levels. `official-microvac` needs the
`@microvac` scope **and** an SLSA provenance attestation, served by the
registry (`dist.attestations`), whose subject is this exact tarball
(`sha512` of the integrity) and whose build repository is under
`github.com/microvac-ai` (`install/provenance.ts`). The server reads the
statement the registry serves; it does not verify the Sigstore signature
again. Any doubt (no attestation, other org, registry error) falls back to
Microvac community. Other levels come from the scope (`@deepseek-ai`,
`@paperclipai`) and the package keywords (`microvac-plugin`, `dsh-plugin` or
a `dsh` field, `paperclip-plugin`/`paperclip-adapter`); anything else is
custom. Community and custom levels need the consent tick, in the install
card, the version change and the marketplace popup alike.

## Marketplace

One search over the enabled sources. Each listing shows its trust level and
an "Install" button that opens the trust popup; a package already installed
shows "Installed" instead.

| Source (default) | Kind | Installs through |
| --- | --- | --- |
| npm `keywords:microvac-plugin` | Microvac plugin | the review above, then `POST /api/microvac/plugins/install` |
| Paperclip catalog (`GET /api/plugins/examples`) | isolated plugin | `POST /api/plugins/install` from its bundled path |
| npm `keywords:paperclip-plugin` | isolated plugin | `POST /api/plugins/install` |
| npm `keywords:paperclip-adapter` | adapter | `POST /api/adapters/install` |
| DSH plugin index (format 1, jsDelivr) | Microvac plugin | the review above |

- `GET /api/microvac/marketplace?q=` searches every enabled source but the
  Paperclip catalog, which the UI reads upstream. At most 50 listings per
  source; a package two sources list shows once. A failing source is
  returned in `errors` and named under the list; the others still answer.
- An index (format 1: `{ format: 1, plugins: [{ name, description,
  versions: [{ version, source: { type: "npm" } }] }] }`) is fetched at most
  once an hour and kept as compact listings. Entries with no npm version are
  left out.
- `GET`/`PUT /api/microvac/marketplace/sources`: the list lives in
  `microvac.yml`, as the config of a `cordis:microvac/marketplace` entry
  (a built-in that runs nothing). Without that entry the defaults apply;
  saving adds it. An index URL must be `https://`; an npm keyword is
  lowercase. Added sources are custom: their packages show as custom unless
  their scope is official. Activity: `microvac.plugin.config_updated`.
- `GET /api/microvac/marketplace/updates` compares each npm-installed
  Microvac plugin with the registry's `latest`; the Installed tab shows
  "Update available: <version>". Updating is a version change.

### DSH compatibility

The DSH index lists names and versions only. A background crawl reads each
listed package's manifest at that version (`registry.npmjs.org/<name>/<version>`)
and compares what it asks for with what Microvac provides: the services in
`dsh.client.inject` (array, or the non-optional keys of the object form) and
its required `@deepseek-ai/*` peers. Microvac provides `cordis`,
`cordis-plugin-loader`, `cordis-plugin-include`, `schemastery`,
`dsh-client-modules`, `dsh-client-ui-slots` and `dsh-client-ui-renderer`
(`MICROVAC_PROVIDED_DSH_SERVICES`). Other peers (react…) are not compared.

- A Marketplace search starts a pass in the background, at most one every
  6 hours; an idle server never reaches the registry. A pass reads the
  enabled index sources of the DSH ecosystem, one request at a time with a
  400 ms pause (about 50 minutes for the first 7,500 packages). It only
  reads the name@versions the cache lacks; a package it cannot read stays
  unknown and is retried next pass.
- Verdicts are kept per name@version in `marketplace-compatibility.json`
  beside `microvac.yml` (written every 100 packages and at the end of a
  pass; versions the index no longer lists are dropped). The index itself is
  held once, as the catalog's compact listings.
- Search: DSH listings carry `compatibility` (`compatible`, `incompatible`,
  `unknown`) and, when incompatible, `missingServices`. Incompatible ones are
  left out and counted in `hiddenIncompatible` unless
  `?incompatible=true`. The tab shows "Compatibility unknown" or
  "Incompatible" (with what is missing), and a "Show incompatible plugins"
  box when some are hidden.
- `MICROVAC_MARKETPLACE_CRAWL=off` turns the crawl off; DSH listings then
  stay "Compatibility unknown".

## Lifecycle

The detail page of a Microvac plugin (`?plugin=<entry id>`) has a "Manage"
card (ADR 0011). Each action is recorded in the activity log.

- **Disable / Enable**: `PUT /api/microvac/plugins/:id/disabled`
  `{ disabled }` sets `disabled: true` on the entry (or drops it) and the
  loader stops or starts the plugin. Its config stays in the file.
  Activity: `microvac.plugin.disabled` / `microvac.plugin.enabled`.
- **Remove**: `DELETE /api/microvac/plugins/:id` deletes the entry, config
  and secrets included, then runs `npm uninstall` beside `microvac.yml` when
  the package is installed there and no other entry loads it. Packages
  Microvac ships (`cordis:` built-ins, bundled `@microvac/*`) only lose their
  entry. Activity: `microvac.plugin.removed`, with `packageRemoved`.
- **Change version** (npm packages installed beside the file): reviewed like
  an install (`preview`, then the reviewed integrity is checked again), then
  `PUT /api/microvac/plugins/:id/version` `{ version, integrity }`. After
  `npm install`, a separate Node process imports the new version and applies
  it with the entry's config. If it throws, the previous version is
  installed back (its integrity is pinned in `package-lock.json`) and the
  route answers 422 `plugin_version_rolled_back` with the plugin's error.
  Activity: `microvac.plugin.version_changed` (from, to, integrity) or
  `microvac.plugin.version_rolled_back`.

Node keeps an imported ES module for the life of the process, so the
kernel cannot swap a package's code while it runs: after a version change
the entry shows "Restart needed" and the previous version keeps running
until the server restarts.

Disable and remove only need an instance admin on a page the operator does
not manage; a version change is an install and also follows
`PAPERCLIP_CORDIS_UI_INSTALL` and `PAPERCLIP_CORDIS_INSTALL_SCRIPTS`.

## Configuration

| Variable | Default | Effect |
| --- | --- | --- |
| `PAPERCLIP_CORDIS_UI_INSTALL` | on | `false` hides the card and refuses the install routes (403, `plugin_ui_install_disabled`). |
| `PAPERCLIP_CORDIS_INSTALL_SCRIPTS` | off | `true` lets npm run the package's install scripts. |
| `MICROVAC_MARKETPLACE_CRAWL` | on | `off` stops the DSH compatibility crawl. |

Hiding the `instance.cordis-plugins` settings page (operator-managed
settings) also refuses installs. npm uses the registry and credentials of the
server's npm configuration.

## Code

- `server/src/microvac/install/installer.ts`: spec validation, `npm view`,
  integrity check, `npm install`.
- `server/src/microvac/install/routes.ts`: policy, preview, install and
  lifecycle routes; mounted by the plugin settings router.
- `server/src/microvac/install/lifecycle.ts`: remove, and version change with
  rollback.
- `server/src/microvac/install/probe.ts`: the start check of a new version.
- `server/src/microvac/settings/plugin-settings.ts`: `add(name)` appends and
  starts an entry.
- `server/src/microvac/install/provenance.ts`: the `official-microvac` check.
- `server/src/microvac/marketplace/`: sources (`sources.ts`), listings and
  update checks (`catalog.ts`), DSH compatibility crawl and cache
  (`compatibility.ts`), routes.
- `ui/src/microvac/settings/PluginInstallCard.tsx`,
  `ui/src/microvac/settings/PluginLifecycleCard.tsx`,
  `ui/src/microvac/settings/MarketplaceTab.tsx`,
  `ui/src/microvac/settings/MarketplaceSources.tsx`,
  `ui/src/microvac/settings/InstallListingDialog.tsx`,
  `ui/src/microvac/settings/TrustConsent.tsx`.
