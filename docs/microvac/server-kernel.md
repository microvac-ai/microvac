# Server kernel

The Microvac server boots a `@deepseek-ai/cordis` kernel (ADR 0001). The code lives in `server/src/microvac/kernel/`; `server/src/index.ts` only calls `startMicrovacServer` from `startServer()`.

## What runs

| Plugin | Role |
| --- | --- |
| `hooks` service (`HookRegistry`) | Hook points: upstream code calls `applyHook(name, value, context)`; plugins call `ctx.hooks.register(name, handler)`. With no kernel running, `applyHook` returns the value unchanged. |
| `microvac/isolated-plugin-host` | Owns Paperclip's plugin worker manager (out-of-process plugins). Stopping it stops every worker. |
| `microvac/legacy-paperclip` | Starts the whole upstream Paperclip server with that worker manager, and shuts it down when the kernel stops. |
| Cordis loader | Creates the built-in client plugins (see `browser-kernel.md`), then mounts `microvac.yml` as one of its entries (`cordis-plugin-include`). |

The three built-in plugins always run and start first, without waiting for `microvac.yml`, so the server starts exactly as before. The upstream startup tests rely on this timing.

## `microvac.yml`

- Location: next to the instance's `config.json` (`resolvePaperclipConfigPath()`), so `~/.paperclip/instances/<id>/microvac.yml` by default.
- Format: the Cordis loader's (a list of `{ id, name, config, disabled }` entries).
- Written with `DEFAULT_ENTRIES` (`start.ts`) when it does not exist: Microvac's own plugins, today `issue-defaults`. It lists the plugins added on top of the built-ins. A file written before a plugin joined the defaults does not get it; add its entry by hand.
- Its entries are children of a loader entry, so `dsh-client-modules` sees them: it serves their client faces and syncs their volatile configuration to the page.
- It is read at startup; restart the server after editing it.
- An unreadable or invalid file stops the server at startup with the loader error.

## Bundled plugins

The loader resolves a plugin's package from `microvac.yml`'s directory, which has no `node_modules`. The plugins Microvac ships (`BUNDLED_PLUGINS`, `bundled-plugins.ts`) are dependencies of the server package; while the kernel runs, a Node resolution hook retries a failed resolution of one of them from the server package. Other packages resolve as usual.

| Plugin | Package | What it does |
| --- | --- | --- |
| `issue-defaults` | `packages/microvac-issue-defaults` | A new issue starts unassigned. `policy`: `unassigned` (default), `last-used` (Paperclip's behaviour), `primary-agent`. Explicit prefills (agent page, assignee group, sub-issue) and restored drafts are kept; recent assignees still sort the list. |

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
