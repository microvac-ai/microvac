# Browser kernel

The Microvac UI runs a second `@deepseek-ai/cordis` kernel in the page (ADR 0002). Its plugins are the **client plugins** the server kernel serves under `/plugins`. Server code lives in `server/src/microvac/kernel/`, browser code in `ui/src/microvac/kernel/`.

## Server side: the web carrier

| Piece | Role |
| --- | --- |
| `WebCarrier` (`web-carrier.ts`) | The `webServer` service the `dsh-client-*` packages register their routes on. Microvac writes it itself; `dsh-host-webserver` and `dsh-plugin-manager` are not used. |
| `webCarrierMiddleware()` (`web-carrier-express.ts`) | Mounted by `app.ts`. `/plugins/*` belongs to the kernel: GET/HEAD go to the carrier's routes, anything it does not serve answers 404 (never the SPA shell). |
| `injectKernelHtml` (`static-index-html.ts`) | Adds the module-system bootstrap (`window.__ModuleLoader__`) and the boot graph (`window.__DSH_BOOT__`) to the HTML shell. |
| `BUILTIN_CLIENT_PLUGINS` (`start.ts`) | `dsh-client-modules`, `dsh-client-ui-slots`, `dsh-client-ui-renderer`, created through the loader at exact versions. |

## Browser side

`main.tsx` calls `startBrowserKernel()` (`boot.ts`). When the page was not served by a server kernel (no `__ModuleLoader__`), it does nothing. Otherwise it builds the module system, starts every served client plugin and mounts the slot renderer. A served client plugin that does not activate is reported by name.

Before the loader, it starts the `hooks` service (`BrowserHooks`, `hooks.ts`): synchronous UI hook points. Upstream UI code calls `applyHook(name, value, context)`, which returns `value` unchanged when no kernel runs; client plugins inject `hooks` and call `ctx.hooks.register(name, handler)`. Handlers run by priority, then in registration order, and are removed with the plugin. Declare a hook point by augmenting `HookPoints` in `hooks.ts`. `issue/default-assignee` decides the assignee a new issue starts with; `issue/default-status` decides its status (`todo` or `backlog`).

The server renders the page for a signed-in board user as the kernel's owner (`shellPeer`, `web-carrier.ts`), so client plugins receive the configured values of their synced fields; agents and anonymous visitors get the defaults.

`clientGraphForActor` reads the last boot-graph injection for the same shell peer and returns a detached JSON copy, or `undefined` if the carrier or graph is unavailable. It is an in-process primitive, not a network endpoint. It invokes all index-injection handlers and propagates their errors. It does not subscribe to changes, guarantee event ordering, or recover from missed changes. A transport must not publish the graph or its revision as an event: even a non-owner graph's revision derives from owner configuration. The existing shell treats every board actor as owner; this is not a new authorization policy for network exposure. A payload-free signal, lifecycle and reconnect semantics, file-watch failures, principal and timing isolation, and independent security review remain necessary before exposure.

`BrowserKernel.reconcile(manifest)` (`boot.ts`) applies a freshly served manifest to the running kernel without disposing it or reloading the page: it stops an entry no longer present (`ctx.loader.remove`) before starting an entry newly present (`ctx.loader.create`, activation initially absent included), using the Cordis plugin loader's own entry-tree primitives — no bespoke restart logic. Re-running it with the same set of ids is a no-op (no entry is stopped or restarted). It reports a new entry's failure through the same `recordClientPluginFailures` the boot path uses, so Settings > Plugins shows it identically. It takes the manifest as a plain argument: it has no opinion on how a tab learns of a change.

**Known limitation (documented, not yet fixed):** `reconcile`'s `{plugins: [{id}]}` shape is a bare id list, not the Host's graph rows (module URLs, revisions, dependencies, config). A tab can only start an id whose code it was already served; an id truly new to that tab's boot graph fails to import ("not a row in the boot graph", same error `@deepseek-ai/dsh-client-modules`'s real `ClientModuleSystem.import` throws for an unknown package) and is reported through `recordClientPluginFailures` like any other failed entry — a reported failure, never a silent success (`boot.test.ts` > "reconciling to an id this tab's boot graph never served reports a failure, not a silent success"). A transport that only relays ids can therefore stop a plugin in a sibling tab but can never truly add one. Fixing this for real cross-tab plugin addition means switching the reconciled input from an id list to the full Host graph and delegating to `ClientEntries.sync(graph)` (`@deepseek-ai/dsh-client-modules`'s own primitive: release check, config, revisions, queueing, idempotency), not the ids-only `ctx.loader.create`/`remove` pair used today.

## Cross-tab plugin lifecycle sync (wired)

Synchronizing the plugin client lifecycle between open tabs of the same browser needed a transport from a server-side or sibling-tab change to `BrowserKernel`. A design that relays the manifest or graph itself between tabs (even same-origin, same-profile) was cross-reviewed and rejected: it stores owner-only config in the `localStorage` fallback indefinitely (a disk leak across logout), and a tab on a different principal (signed-out, or a different kind of actor in the same profile) could receive another principal's graph, since the graph varies by principal kind (`shellPeer`), not by company. Relaying a same-origin, same-tab's own already-rendered data to its own sibling tabs is not new network exposure by itself (same-origin script can already `fetch('/')` with the session cookie), but trusting a sibling tab's copy instead of the receiving tab's own server-enforced principal is the actual risk, not the channel.

The shape, as implemented:

1. `cross-tab-signal.ts` (`createCrossTabPluginSignal`): `BroadcastChannel` only for the signal; no `localStorage` relay fallback. A missing `BroadcastChannel` makes `notify()` a no-op and skips every listener (`openChannel` returning undefined).
2. The message is payload-free: `{type: "graph-maybe-changed", from: tabId}` — no graph, revision, ids or config ever crosses the channel.
3. `startBrowserKernel` posts it once this tab's own boot settles (`sync.notifyChanged()`). **Not yet wired:** posting again after a plugin enable/disable/config change through Settings > Plugins — that code path was not located in this slice; a future tranche finds it and calls `notifyChanged()` there too.
4. A receiving tab ignores its own echo (by `tabId`), debounces while visible (~500ms) and defers to the next `visibilitychange` while hidden; it never polls on a timer (`cross-tab-signal.test.ts`).
5. On the signal, `cross-tab-sync.ts` (`wireCrossTabPluginSync`) refetches its own shell (`fetch("/", {credentials: "same-origin", cache: "no-store"})`): the server renders that response for the tab's own current session, so the tab's principal isolation is enforced by the server, never by trusting a sibling tab's data.
6. `boot-graph-parser.ts` (`parseBootGraph`) parses the refreshed `__DSH_BOOT__` graph from that response (pinned to `renderIndexInjections`'s own output shape, no `eval`; tested against a byte-for-byte mirror of `scriptJson`/`renderIndexInjections`, including `<` escaping). `BrowserKernel.syncGraph(graph)` (`boot.ts`) then calls the real `ClientEntries.sync(graph)` (`modules.entries.sync`, now part of the `ClientModuleSystem` contract), not id-list `reconcile`, so release mismatches, config, revisions and queueing all come from the package that already owns them, then reports failures through the same `recordClientPluginFailures` path as boot and `reconcile`.
7. A frozen, bfcache'd or offline tab catches up on `pageshow` (`persisted`) or `online`; a fetch or parse failure retries with exponential backoff (1s, 2s, 4s, 8s, 16s, 30s capped); a shell response with no graph (signed out) is a no-op, never an error.

Tests: the relay with injected `BroadcastChannel` fakes — own-echo ignored, no-op without `BroadcastChannel`, debounce-while-visible, defer-then-fire-once-visible, dispose releases the channel (`cross-tab-signal.test.ts`, 5 tests); the shell parser round-tripped against a pinned mirror of `renderIndexInjections`, including `<` escaping and multiple global rows (`boot-graph-parser.test.ts`, 5 tests); the wiring — refetch-and-sync on a sibling signal, payload-free `notifyChanged`, signed-out no-op, exponential backoff then success, `pageshow`/`online` catch-up, dispose releases everything (`cross-tab-sync.test.ts`, 8 tests); and `BrowserKernel.syncGraph` applying a graph row this tab was never served at boot, unlike ids-only `reconcile` (`boot.test.ts`).

**Known gap:** every test above drives `ClientEntries.sync` through a fake, not the real `@deepseek-ai/dsh-client-modules` package (its documented `sync(graph)` contract — release check, config, revisions, queueing, idempotency — is relied on, not independently re-proven here). A revision replacement, a config change reaching a running activation, and a release mismatch leaving the kernel untouched are the real package's own responsibility and remain unverified against the actual package in this repo's suite.


The module system hands the page document-relative references (`plugins/…`). The UI is a SPA served from the site root on every route, so the kernel loads bundles and assets from the site root (`site-root.ts`); otherwise a deep route such as `/ESS/issues` would fetch the HTML shell instead of a bundle.

`static-modules.ts` hands client plugin bundles the page's own `react`, `react-dom` and `@deepseek-ai/cordis` (one instance of each). `ui/vite.config.ts` adds `browserKernelPlugin()`, which gives `@deepseek-ai/cordis-plugin-loader` (a Node package) browser stand-ins for the Node built-ins and `process` it reads, without shimming them for the rest of the UI.

## Slots: one registry

The `slots` service of `dsh-client-ui-slots` is the only slot registry. `PaperclipSlotsPlugin` (`paperclip-slots.tsx`):

- occupies the `root` slot and declares one `list` slot per Paperclip slot type, keyed `paperclip.<type>` (for example `paperclip.sidebar`), plus Microvac's own slots (`microvac.plugin-settings`, `microvac.task-mode-tab`, `microvac.agent-settings`);
- is plugged before the loader, so it declares those slots as soon as the `slots` entry provides its service, before any client plugin registers into one. Registering into an undeclared slot fails that plugin; other active entries remain running;
- installs a `session` scope adapter that always yields the absent binding. The renderer renders `root` inside the `session-maybe` scope, and Paperclip pages keep their own state, so the browser kernel has no session.

An entry in a `list` slot needs an `id` (`ctx.slots.register({ name, id }, component)`); use the plugin name.

Paperclip still renders its pages in its own React root. Each `PluginSlotOutlet` (`ui/src/plugins/slots.tsx`) mounts a `KernelSlotHost` next to the isolated plugins' slots; the root occupant renders the matching `paperclip.<type>` slots into that host through a portal. Isolated plugins keep working unchanged.

A portal keeps the contexts of the root that renders it, so the host captures the page contexts the Microvac UI hooks read (query client, selected company, toasts) and the root occupant provides them again around its portal (`ui/src/microvac/kernel/host-bridge.tsx`): `useQuery`, `useSelectedCompany` and `useToast` work in a slot occupant as on a page. Router hooks are not bridged.

## When a client plugin does not start

The kernel names each client plugin that did not activate and why: the import error, the services it still waits for, or the error its `apply` threw (`apply failed: …`). Settings > Plugins shows the reason next to the plugin; the console logs `microvac: client plugins did not activate`.

`ui/src/microvac/kernel/bundled-plugins-boot.test.ts` boots every committed `packages/*/lib/client.js` with the real slot registry and renderer bundles, so a bundle that breaks the kernel (rc.30–rc.33: a `list` slot entry without `id`) fails CI.

## Service worker

`ui/public/sw.js` never caches `/plugins/*`: the bundle URLs carry their revision, and the browser fetches them from the network, so a client plugin is never served stale.

## Not yet used

`@deepseek-ai/dsh-client-store` is not installed: it imports `zustand` and `immer`, which no ADR lists, and no client plugin needs a store yet. Add it with the first client plugin that does.
