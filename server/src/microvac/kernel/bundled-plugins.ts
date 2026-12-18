import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

/**
 * Plugins Microvac ships as dependencies of the server package. `microvac.yml`
 * lives in the data directory, and the Cordis loader (and `dsh-client-modules`,
 * which reads their `package.json`) resolve the packages it lists from that
 * file's directory, which has no `node_modules`.
 */
export const BUNDLED_PLUGINS: readonly string[] = ["@microvac/plugin-issue-defaults", "@microvac/plugin-bottom-bar", "@microvac/plugin-decisions-classic", "@microvac/plugin-decisions-native", "@microvac/plugin-blocked", "@microvac/plugin-openui-cards", "@microvac/plugin-task-routing", "@microvac/plugin-wayfinder", "@microvac/plugin-sales", "@microvac/plugin-bitwarden", "@microvac/plugin-probe-monitors", "@microvac/plugin-agent-live-watch", "@microvac/plugin-archify", "@microvac/plugin-dashboard-classic", "@microvac/plugin-floorplan", "@microvac/plugin-watch-plan-checklist", "@microvac/plugin-home-overview", "@microvac/plugin-publications", "@microvac/plugin-pr-ci-monitor", "@microvac/plugin-watch-plan", "@microvac/plugin-secret-requests", "@microvac/plugin-daneel"];

const fromServer = createRequire(new URL("../../../package.json", import.meta.url));

function isBundled(specifier: string): boolean {
  return BUNDLED_PLUGINS.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/**
 * Lets `import()` and `require` find the bundled plugins (and their subpaths)
 * from anywhere: a resolution that fails is retried from the server package.
 * Any other specifier, and any specifier that resolves on its own, is left to
 * Node. The bundled packages only export `default` conditions, so the CommonJS
 * resolution is also the ES module one.
 * @returns a function that removes the resolution.
 */
export function resolveBundledPlugins(): () => void {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (!isBundled(specifier)) throw error;
        return { url: pathToFileURL(fromServer.resolve(specifier)).href, shortCircuit: true };
      }
    },
  });
  return () => hooks.deregister();
}
