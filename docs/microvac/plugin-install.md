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

Removing a plugin and changing its version stay manual: edit `microvac.yml`
(and the `package.json` beside it). A package already listed in the file is
refused (409).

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
- `server/src/microvac/install/routes.ts`: policy, preview and install routes;
  mounted by the plugin settings router.
- `server/src/microvac/settings/plugin-settings.ts`: `add(name)` appends and
  starts an entry.
- `ui/src/microvac/settings/PluginInstallCard.tsx`.
