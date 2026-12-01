# Server kernel

The Microvac server boots a `@deepseek-ai/cordis` kernel (ADR 0001). The code lives in `server/src/microvac/kernel/`; `server/src/index.ts` only calls `startMicrovacServer` from `startServer()`.

## What runs

| Plugin | Role |
| --- | --- |
| `hooks` service (`HookRegistry`) | Hook points: upstream code calls `applyHook(name, value, context)`; plugins call `ctx.hooks.register(name, handler)`. With no kernel running, `applyHook` returns the value unchanged. |
| `microvac/isolated-plugin-host` | Owns Paperclip's plugin worker manager (out-of-process plugins). Stopping it stops every worker. |
| `microvac/legacy-paperclip` | Starts the whole upstream Paperclip server with that worker manager, and shuts it down when the kernel stops. |
| Cordis loader + include | Loads `microvac.yml`. |

The three built-in plugins always run and start first, without waiting for `microvac.yml`, so the server starts exactly as before. The upstream startup tests rely on this timing.

## `microvac.yml`

- Location: next to the instance's `config.json` (`resolvePaperclipConfigPath()`), so `~/.paperclip/instances/<id>/microvac.yml` by default.
- Format: the Cordis loader's (a list of `{ id, name, config, disabled }` entries).
- Written as `[]` when it does not exist. It lists the plugins added on top of the built-ins.
- An unreadable or invalid file stops the server at startup with the loader error.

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
