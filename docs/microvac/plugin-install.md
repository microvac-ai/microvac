# Installing Microvac plugins from the UI

Implements ADR 0003. Settings > Plugins (the Microvac plugin page, `instance/cordis-plugins`) has an "Install a plugin" card for the instance admin.

## Flow

1. The admin enters an npm package name and an **exact** version (`1.2.3`;
   no range, tag, URL or path).
2. `POST /api/microvac/plugins/install/preview` reads the registry with
   `npm view` and shows the description, the `dist.integrity`, and the npm
   install scripts the package declares (`preinstall`, `install`,
   `postinstall`, `prepare`).
3. "Approve and install" sends the reviewed integrity to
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
- `ui/src/microvac/settings/PluginInstallCard.tsx`,
  `ui/src/microvac/settings/PluginLifecycleCard.tsx`.
