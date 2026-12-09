// @ts-check
/**
 * Host face of the `issue-defaults` plugin. It only holds the configuration:
 * `policy` and `status` are volatile, so `dsh-client-modules` syncs them to
 * the client face (`./client.js`), which applies them in the new issue
 * dialog. `status` is also read server-side (`server/src/microvac/issue-
 * default-status.ts`) so API, agent and Hermes creates without an explicit
 * status get it too. Plain JavaScript: the kernel's loader imports plugins
 * with Node's own `import()`.
 *
 *     # microvac.yml
 *     - id: issue-defaults
 *       name: "@microvac/plugin-issue-defaults"
 *       config:
 *         policy: last-used
 *         status: backlog
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-issue-defaults";

/** Same list, same order, as `POLICIES` in `./client.js`; the default first. */
const POLICIES = /** @type {const} */ (["unassigned", "last-used", "primary-agent"]);

/** Same list, same order, as `STATUSES` in `./client.js`; the default first. */
const STATUSES = /** @type {const} */ (["todo", "backlog"]);

export const Config = z.object({
  policy: z
    .union(POLICIES)
    .default("unassigned")
    .volatile()
    .description(
      "Assignee a new issue starts with when nothing explicit chose one: " +
        "none (unassigned), the last one used (last-used), or the company's primary agent (primary-agent).",
    ),
  status: z
    .union(STATUSES)
    .default("todo")
    .volatile()
    .description(
      "Status a new issue starts with when nothing explicit chose one: todo (routed and woken up) or backlog (left alone).",
    ),
});

/** The host face has nothing to start. */
export function apply() {}
