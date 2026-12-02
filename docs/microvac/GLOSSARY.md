# Microvac glossary

Canonical terms for the Microvac fork. Microvac-specific docs live under `docs/microvac/` so upstream merges never conflict with them.

| Term | Meaning | Not to be confused with |
| --- | --- | --- |
| **Kernel** | The `@deepseek-ai/cordis` context that boots Microvac. It owns startup, loads every plugin listed in `microvac.yml`, and orders them through `inject`. One kernel runs on the server, one in the browser. | The Paperclip server process (now a plugin of the kernel). |
| **Cordis plugin** | A trusted, in-process extension loaded by the kernel. It has the full rights of the server (database, secrets, files). Core modules, adapters and the three Microvac changes are Cordis plugins. | Isolated plugin. |
| **Isolated plugin** | A Paperclip SDK plugin (`@paperclipai/plugin-sdk`) running in its own worker process with granted capabilities. Hosted by the isolated plugin host. Default home for unaudited third-party code. | Cordis plugin. |
| **Isolated plugin host** | The existing Paperclip plugin system (`server/src/services/plugin-*.ts`), kept as one Cordis plugin that runs isolated plugins. | Kernel. |
| **Legacy plugin** | The current Paperclip server wrapped as a single Cordis plugin. It emits kernel events at hook points so new plugins can answer them. Shrinks as modules are extracted (strangler fig). | Isolated plugin host. |
| **Hook point** | A place in legacy code that emits a kernel event or calls a kernel service instead of deciding alone (e.g. "which block reasons apply to this issue?"). The only allowed edit to upstream files. | — |
| **Extraction** | Replacing one legacy module (issues, statuses, an adapter…) with a Cordis plugin. After extraction, upstream fixes to that module are ported by hand or dropped. | Rebranding. |
| **Client plugin** | The browser half of a plugin: a bundle declared under `dsh.client` in `package.json`, served under `/plugins` and loaded lazily by `@deepseek-ai/dsh-client-modules`. Adding one needs no UI rebuild. | Isolated plugin UI (bridge). |
| **Slot** | A typed UI extension position from `@deepseek-ai/dsh-client-ui-slots` (`single`, `list`, `keyed`, `chain`, `hoc`). The browser kernel's slot service is the single slot registry; Paperclip plugin slots are mapped onto it. | Paperclip `ui/src/plugins/slots.tsx` (now an adapter onto the registry). |
| **Run settings** | Per-issue model, reasoning effort and options chosen at issue creation, passed to the adapter for that issue's runs only. Never written to the agent's global config. | Agent adapter config. |
| **Run settings catalog** | What an adapter declares it supports: models, effort levels, options. The UI renders a generic form from it. | Hard-coded per-adapter UI. |
| **Block reason** | Why an issue cannot progress. Computed, not stored as a status. Registered by plugins in an open registry (id, label, priority, detector). Defaults: `awaiting_human_answer`, `blocked_by_child`, `agent_failed`. A parent shows the highest-priority reason of its own and its children. | Issue status (`blocked` stays a status). |
| **Unassigned default** | New issues start with no assignee; the "last picked agent" prefill is removed. Provided by the `issue-defaults` plugin. | Draft restore. |
| **Instance admin** | The only role allowed to install Cordis plugins from the UI. | Company owner. |
| **Push notification** | Web Push sent by the push plugin when an issue enters a block reason configured to notify (default: `awaiting_human_answer`). | In-app "Needs You" view. |
| **`microvac.yml`** | The kernel config file (Cordis loader format) in the data directory: plugin list plus each plugin's schema-validated config. Hot-reloaded; the settings screen writes to it. | `~/.paperclip/adapter-plugins.json` (legacy). |
| **Decision** | Something waiting for a human's answer: an agent's card (question, confirmation, item verdicts, plan review) or a native approval (hire, budget, join request). | Blocked task; agent failure; recovery action. |
| **Decisions page** | The one place to answer every decision the user is allowed to answer, as a single list (no "For you / Company / Everyone" tabs); each card is marked "for you" or "anyone". Provided by a page plugin: `native` (Microvac) or `classic` (upstream). | Inbox (a list of tasks); the Questions isolated plugin (kept for comparison). |
| **Answer-first card** | The layout of an open decision: title, question, recommended option, answer controls; the agent's full context folded below. Used on the Decisions page and in the issue thread. | Upstream interaction card (context first, buttons last), kept as the fallback. |
| **Answer session** | Answering decisions in a row: answering a card folds it and opens the next one in place, with a count of what is left. A push notification opens the Decisions page on its card to start one. | Focus mode (one card per screen), not built. |
| **Snooze** | Hide a decision until a given time; the only triage action on a card, in its "…" menu. Same data as upstream decision triage. | Archive; withdraw. |
| **Grouping** | How the Decisions page groups its list (project by default). Chosen on the page; V1 remembers the last choice; later an instance default and a user default. | Sort (oldest / newest first). |
| **Blocked task** | An open task that cannot progress and is not waiting on a human answer: status `blocked`, or a computed block reason other than `awaiting_human_answer`. Listed on the Blocked page and in Inbox › Blocked, never on the Decisions page. Agent Ops handles it. | Decision. |
| **Page plugin** | A Microvac plugin that provides the component a route shows (e.g. `/decisions`, `/blocked`). Swapping plugins in the settings swaps the page; the upstream page is wrapped as the `classic` page plugin. | Slot occupant inside a page. |
| **Microvac UI** | The versioned module the host hands every client plugin, beside React and Cordis: base components, decision answer forms, API client, current company and user. The public contract for plugin UIs; upstream internals stay private. | `ui/src` internals. |
| **Bottom bar** | The mobile navigation bar. Its entries are configurable: instance default (Home, Chat, New Task, Tasks, Decisions, Inbox) in V1, a per-user choice later. | Sidebar. |
