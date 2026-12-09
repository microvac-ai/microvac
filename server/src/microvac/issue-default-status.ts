import { activePluginSettings } from "./settings/plugin-settings.js";

export const ISSUE_DEFAULTS_PLUGIN_NAME = "@microvac/plugin-issue-defaults";

/**
 * Status a new issue starts with when the caller (API, agent, Hermes) left it
 * unset: the `issue-defaults` plugin's `status` setting (`todo` by default,
 * `backlog` possible), read straight from the running plugin's config — the
 * UI-only Cordis hooks (`./kernel/hooks.ts`) never run on the server's own
 * create path. No plugin running, or a value outside the plugin's own
 * schema: `todo`, the schema's default.
 */
export function defaultIssueCreateStatus(): "todo" | "backlog" {
  const settings = activePluginSettings();
  const plugin = settings?.list().find((entry) => entry.name === ISSUE_DEFAULTS_PLUGIN_NAME);
  if (!settings || !plugin) return "todo";
  const value = settings.runtimeConfig(plugin.id).status;
  return value === "backlog" ? "backlog" : "todo";
}
