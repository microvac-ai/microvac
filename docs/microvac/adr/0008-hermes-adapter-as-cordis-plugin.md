# 0008. The Hermes adapter package is a built-in Cordis plugin

The Hermes adapter package was imported by the server's adapter registry. It is now a Cordis plugin (`@paperclipai/hermes-paperclip-adapter/cordis`) that the kernel applies directly on the root context, before the legacy server, and that provides `hermes_local` and `hermes_gateway` through the kernel's `adapters` service.

It is mounted directly on the root rather than through a `microvac.yml` entry because runs need the Hermes adapters at startup, before the loader reads the file, and because the server ships as a bundle: the kernel imports the package so the bundle carries it.

`hermes_local` and `hermes_gateway` stay in `BUILTIN_ADAPTER_TYPES`, so an external adapter plugin can still override them and pause or resume the override as before.

## Activable, with a confirmation naming the affected agents (2026-12-16)

The plugin was a built-in with no switch: `KERNEL_BUILT_INS.hermes` always mounted it, and turning it off meant removing a line from `start.ts` and shipping a new release (MON-1837, MON-1844). An instance where every agent runs on `hermes_local` cannot safely wait for that; the switch now lives in Settings > Plugins, next to every other plugin's lifecycle control (ADR 0011).

- **Still mounted before the legacy server, not through `microvac.yml`.** `HermesAdapterLifecycle` (`server/src/microvac/hermes-adapter/lifecycle.ts`) wraps `root.plugin(hermesAdapterPlugin)`/`fiber.dispose()` and is constructed in `start.ts` before `legacyPaperclipPlugin`, preserving the startup order this ADR already required. `KERNEL_BUILT_INS.hermes` is gone; the kernel's built-ins registry (`builtins.ts`) now only lists the always-on, non-toggleable entries.
- **On/off state in its own private JSON file** (`hermes-adapter.json`, mode 0600, next to `microvac.yml`), not a `microvac.yml` entry: the file only records `enabled`/`changedAt`/`changedBy`, read synchronously at boot so the kernel can decide whether to mount before any `await`. Disabling never deletes this file or any other plugin data; re-enabling mounts a fresh fiber with the same adapter registrations.
- **Switched off cleanly, not to a crash.** Disabling disposes the fiber (`ctx.effect` cleanup unregisters `hermes_local`/`hermes_gateway` from the adapter registry). `getServerAdapter(type)` already falls back to the generic `process` adapter when no adapter is registered (`registry.ts`); an agent configured for `hermes_local` or `hermes_gateway` then fails its next run with that adapter's own clear configuration error (no `command` configured), not a kernel crash.
- **The toggle confirms, naming every agent it would affect.** `GET/PUT /api/microvac/plugins/hermes-adapter` (instance admin only) returns the plugin's settings together with `affectedAgents`: every agent, across every company, currently configured for `hermes_local` or `hermes_gateway` (`findHermesAdapterAffectedAgents`). Settings > Plugins shows it as one more toggleable built-in row (`InstalledPluginList`); switching it off opens the same confirmation pattern as `PluginLifecycleCard`'s removal dialog, listing those agents, before calling the API.
