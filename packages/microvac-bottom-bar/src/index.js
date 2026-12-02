// @ts-check
/**
 * Host face of the `bottom-bar` plugin. It only holds the configuration:
 * `entries` is volatile, so `dsh-client-modules` syncs it to the client face
 * (`./client.js`), which gives it to the page's bottom bar registry. Disable
 * the plugin to get the upstream bar back.
 *
 *     # microvac.yml
 *     - id: bottom-bar
 *       name: "@microvac/plugin-bottom-bar"
 *       config:
 *         entries: home, chat, new-task, tasks, decisions, inbox
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-bottom-bar";

/** Instance default (`docs/microvac/decisions.md`): Decisions replaces Agents. */
export const DEFAULT_ENTRIES = "home, chat, new-task, tasks, decisions, inbox";

export const Config = z.object({
  entries: z
    .string()
    .default(DEFAULT_ENTRIES)
    .volatile()
    .description(
      "Mobile bottom bar entries, in order, separated by commas. Upstream: home, chat, new-task, tasks, " +
        "agents, inbox, decisions; page plugins add their own (e.g. blocked). Unknown entries are skipped.",
    ),
});

/** The host face has nothing to start. */
export function apply() {}
