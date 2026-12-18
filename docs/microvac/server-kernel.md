# Server kernel

The Microvac server boots a `@deepseek-ai/cordis` kernel (ADR 0001). The code lives in `server/src/microvac/kernel/`; `server/src/index.ts` only calls `startMicrovacServer` from `startServer()`.

## What runs

| Plugin | Role |
| --- | --- |
| `hooks` service (`HookRegistry`) | Hook points: upstream code calls `applyHook(name, value, context)`; plugins call `ctx.hooks.register(name, handler)`. With no kernel running, `applyHook` returns the value unchanged. |
| `adapters` service (`AdapterHost`, `adapters.ts`) | Plugins provide built-in adapters with `ctx.adapters.provide(module)`; an adapter leaves the registry when its plugin stops. An external adapter plugin overriding the same type stays in front. |
| `secretProviders` service (`SecretProviderHost`, `secret-providers.ts`) | Trusted plugins provide secret providers with `ctx.secretProviders.provide(module)` (ADR 0023); the core registry asks it before the built-in list, and a provider leaves when its plugin stops. A plugin may add a provider id, never replace a built-in one. `ctx.secretProviders.host` gives a data dir and the `local_encrypted` credential store; `ctx.secretProviders.errors` gives the error classes the core maps to HTTP statuses (`SealedVaultError` → 423). First user: `@microvac/plugin-bitwarden`. |
| `@paperclipai/hermes-paperclip-adapter` | The Hermes adapter package (`packages/adapters/hermes/src/cordis.ts`), the first plugin extracted from upstream: provides `hermes_local` and `hermes_gateway`. The server's adapter registry no longer imports it. Mounted/unmounted on the root by `HermesAdapterLifecycle` (`microvac/hermes-adapter/lifecycle.ts`), not through the `builtIns` registry: it is activable from Settings > Plugins, with its on/off state in its own `hermes-adapter.json` file (ADR 0008). |
| `microvac/isolated-plugin-host` | Owns Paperclip's plugin worker manager (out-of-process plugins). Stopping it stops every worker. |
| `microvac/legacy-paperclip` | Starts the whole upstream Paperclip server with that worker manager, and shuts it down when the kernel stops. |
| Cordis loader | Creates the built-in client plugins (see `browser-kernel.md`), then mounts `microvac.yml` as one of its entries (`cordis-plugin-include`). |

The built-in plugins always run and start first, without waiting for `microvac.yml`, so the server starts exactly as before, with the Hermes adapters registered before any run. The upstream startup tests rely on this timing. Server tests that skip the kernel and need the Hermes adapters call `provideHermesAdapters()` (`server/src/__tests__/helpers/hermes-adapters.ts`).

## `microvac.yml`

- Location: next to the instance's `config.json` (`resolvePaperclipConfigPath()`), so `~/.paperclip/instances/<id>/microvac.yml` by default.
- Format: the Cordis loader's (a list of `{ id, name, config, disabled }` entries).
- Written with `DEFAULT_ENTRIES` (`start.ts`) when it does not exist: Microvac's own plugins, today `issue-defaults`, `bottom-bar`, `decisions-native`, `blocked`, `openui-cards`, the push notifications plugin, `daneel`, `task-routing`, `secret-requests` and `home-overview`. It lists the plugins added on top of the built-ins. A file written before a plugin joined the defaults does not get it; add its entry by hand.
- Its entries are children of a loader entry, so `dsh-client-modules` sees them: it serves their client faces and syncs their volatile configuration to the page.
- Hot-reloaded: the kernel watches the file's directory and applies a hand edit without a restart. A file that cannot be reloaded leaves the running plugins as they were and logs a warning.
- An unreadable or invalid file stops the server at startup with the loader error.

## Settings screen

Instance settings › Plugins (page key `instance.cordis-plugins`, `ui/src/microvac/settings/`) opens on the Installed list (ADR 0011): the entries of `microvac.yml`, the built-in plugins the kernel always runs (read-only), the isolated Paperclip plugins (link to their upstream detail page) and the npm adapters (link to Adapters), each with its trust level (`packages/shared/src/microvac/trust.ts`). A Microvac plugin opens a detail page (`?plugin=<entry id>`): name, description, version, state, trust level, a form generated from its config schema (`server/src/microvac/settings/`), its own panel, and folded technical details (package, entry id, integrity from `package-lock.json`, last startup error).

- API: `GET /api/microvac/plugins`, `GET /api/microvac/plugins/builtins` and `PUT /api/microvac/plugins/:id/config`, instance admins only. A save writes the file through the loader (temporary file, then rename) and the kernel applies the new config to the running plugin.
- The server checks a config against the plugin's schema before writing it; a rejected config answers 422 with the schema's issues.
- Secrets: a field with `role("secret")` is never sent to the browser; the screen shows whether it holds a value. A save that leaves a secret empty keeps its value. Request bodies on these routes are kept out of the HTTP logs, and the activity log records which keys changed, never their values.
- The form covers objects, strings, numbers, booleans and choices (unions of constants). Other schema types (lists, dictionaries, other unions) show their current value; edit them in the file.
- `PAPERCLIP_HIDDEN_SETTINGS=instance.cordis-plugins` hides the page and refuses saves.
- Each plugin detail page hosts the `microvac.plugin-settings` slot (`MICROVAC_PLUGIN_SETTINGS_SLOT`), with `{ pluginName }` as context, where a client plugin can add a panel of its own.

## Bundled plugins

The loader resolves a plugin's package from `microvac.yml`'s directory, which has no `node_modules`. The plugins Microvac ships (`BUNDLED_PLUGINS`, `bundled-plugins.ts`) are dependencies of the server package; while the kernel runs, a Node resolution hook retries a failed resolution of one of them from the server package. Other packages resolve as usual.

| Plugin | Package | What it does |
| --- | --- | --- |
| `issue-defaults` | `packages/microvac-issue-defaults` | A new issue starts unassigned, in `todo`. `policy`: `unassigned` (default), `last-used` (Paperclip's behaviour), `primary-agent`. `status`: `todo` (default, routed and woken up right away), `backlog` (left alone). Explicit prefills (agent page, assignee group, sub-issue) and restored drafts are kept; recent assignees still sort the list. An API, agent or Hermes create without an explicit status gets the same `status` setting, read server-side (`server/src/microvac/issue-default-status.ts`). |
| `bottom-bar` | `packages/microvac-bottom-bar` | Instance layout of the mobile bottom bar. `entries`: ids in order (default `home, chat, new-task, tasks, decisions, inbox`); page plugins add ids. Disable it for the upstream bar. See `page-plugins.md`. |
| `decisions-classic` | `packages/microvac-decisions-classic` | Provides the upstream Decisions page and interaction card through the page slots, untouched. No setting. Not in the defaults; enable it instead of `decisions-native` to get the upstream page back. |
| `decisions-native` | `packages/microvac-decisions-native` | The Microvac Decisions page (one answer-first list, grouping, snooze, answer session, keyboard) and the answer-first interaction card. No setting. See `decisions.md`. |
| `blocked` | `packages/microvac-blocked` | The Blocked page (`/:prefix/blocked`): blocked tasks by block reason, with Retry run, Reassign, Unblock and Report to agent. `reportToAgentId`: the agent Report to agent assigns a subtask to (empty: the action is hidden). Adds a `blocked` bottom bar entry. See `decisions.md`. |
| `openui-cards` | `packages/microvac-openui-cards` | Rich decision and presentation cards written by agents in OpenUI Lang (`plugin_card` kind, ADR 0015): validates the cards and their answers, draws them on every decision surface. No setting. Its skill is in the app skills catalog. See `openui-cards.md`. |
| `task-routing` | `packages/microvac-task-routing` | Routes `todo` tasks without assignee to an agent, a project and run settings through the company's decision model (ADR 0016). `sweepMinutes` (default 10). Per-company settings (on/off, thresholds, hesitation policy, model allowlist, reserved projects switch) in its panel, per-agent reserved projects on the agent page (ADR 0021); fills the `issue.runSettings.check`, `issue.assignment.check` and `issue.wakePrompt.sections` hook points. Server side: `server/src/microvac/task-routing/` (port, settings store, routes). See `task-routing.md`. |
| `sales` | `packages/microvac-sales` | Sales of several products (Gumroad), campaign mandates validated by a decision card, calibration batch, monthly quotas, and the publication tool guarded by the active mandate (ADR 0022). Off by default. Sales page in the sidebar. Server side: `server/src/microvac/sales/` (port, state store, routes). See `sales.md`. |
| `wayfinder` | `packages/microvac-wayfinder` | Registers the Wayfinder, Grilling, Research and Delivery task modes (ADR 0018) with their skills and mode hooks. Not in the defaults: add `{ id: wayfinder, name: "@microvac/plugin-wayfinder" }` to `microvac.yml` to enable it. `childAssignment` (`parent`, default; `none`; `perMode` with `agents`), overridable per company under `companies`. See `task-modes.md`. |

## Shutdown

`StartedServer.shutdown(signal)` disposes the kernel: plugins stop in reverse order, so the legacy server stops before the plugin workers.

## Adding a hook point

Declare it by augmenting `HookPoints` in the module that owns it, then call `applyHook` at that point in upstream code. Keep the upstream edit to the call itself.

```ts
declare module "../microvac/kernel/hooks.js" {
  interface HookPoints {
    "issue/create-input": { value: CreateIssueInput; context: { companyId: string } };
  }
}
```
