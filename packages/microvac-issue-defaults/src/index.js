// @ts-check
/**
 * Host face of the `issue-defaults` plugin. It only holds the configuration:
 * `policy` is volatile, so `dsh-client-modules` syncs it to the client face
 * (`./client.js`), which applies it in the new issue dialog. Plain JavaScript:
 * the kernel's loader imports plugins with Node's own `import()`.
 *
 *     # microvac.yml
 *     - id: issue-defaults
 *       name: "@microvac/plugin-issue-defaults"
 *       config:
 *         policy: last-used
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-issue-defaults";

/** Same list, same order, as `POLICIES` in `./client.js`; the default first. */
const POLICIES = /** @type {const} */ (["unassigned", "last-used", "primary-agent"]);

export const Config = z.object({
  policy: z
    .union(POLICIES)
    .default("unassigned")
    .volatile()
    .description(
      "Assignee a new issue starts with when nothing explicit chose one: " +
        "none (unassigned), the last one used (last-used), or the company's primary agent (primary-agent).",
    ),
});

/** The host face has nothing to start. */
export function apply() {}
