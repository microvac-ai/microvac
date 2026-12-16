/**
 * The server side of the `watch-plan` plugin (Microvac ADR 0037, MON-1834).
 *
 * Scaffold tranche (MON-1834 part 1 of a sequenced migration, see the issue's
 * plan comment): this port only tracks whether the plugin is currently
 * running, the same question `activeSalesDesk`/`activeTaskRoutingDesk`
 * answer for their plugins. The watch-plan engine
 * (`server/src/microvac/watch-plan/*`: engine, scheduler-hook, templates,
 * default-template, check-deciders, arm, paused-plan-poll,
 * template-proposals, view, github-workflow-search, npm-registry), its
 * routes (`server/src/routes/microvac-watch-plan-template*.ts`) and the
 * `watch_plan` monitor-registry registration (today wired from
 * `services/heartbeat/scheduling.ts`) still live in the core and move behind
 * this port in the next tranches. Until then, toggling this plugin has no
 * behavior effect: it only proves the bundling, build and Settings > Plugins
 * plumbing ahead of moving the engine.
 *
 * Opened through `microvacPorts` (MON-1837): the plugin's own context opens
 * `watchPlanPort`, so the port starts and stops with the plugin instead of
 * showing as a separate built-in row in Settings > Plugins.
 */

let activeToken: symbol | null = null;

/** Whether the watch-plan plugin is currently running. */
export function activeWatchPlanPlugin(): boolean {
  return activeToken !== null;
}

/**
 * Marks the plugin active until the returned function runs (the plugin's
 * effect). Tokened like `serveSalesDesk`/`serveTaskRoutingDesk`, so a stale
 * stop from a previous start cannot clobber a later one.
 */
export function serveWatchPlanPlugin(): () => void {
  const token = Symbol("watch-plan-plugin");
  activeToken = token;
  return () => {
    if (activeToken === token) activeToken = null;
  };
}

/** The `watchPlanPort` the watch-plan plugin opens through `microvacPorts`: it lives while the plugin runs. */
export class WatchPlanPortService {
  serve(): () => void {
    return serveWatchPlanPlugin();
  }
}

/** The `watchPlanPort` factory `microvacPorts` declares. */
export function watchPlanPort() {
  return () => new WatchPlanPortService();
}
