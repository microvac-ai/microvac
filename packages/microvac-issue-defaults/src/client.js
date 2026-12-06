// @ts-check
/**
 * Client face of the `issue-defaults` plugin, in the page module loader's
 * format (`dsh-client-modules` serves it under `/plugins` as is). It decides
 * the assignee and the status a new issue starts with, through the UI hook
 * points `issue/default-assignee` and `issue/default-status`. A page's
 * prefill or a restored draft never reach either hook point, so they are kept.
 *
 * `policy` and `status` are the host face's volatile fields, synced by
 * `dsh-client-modules`; the client face must not declare a Config of its own.
 */
window.__ModuleLoader__.load({
  id: "@microvac/plugin-issue-defaults",
  factory: () => {
    /**
     * - `unassigned`: no assignee; the user picks one.
     * - `last-used`: Paperclip's choice, the last assignee used in this
     *   company, else the primary agent.
     * - `primary-agent`: the company's primary agent (else its CEO, else its
     *   first agent).
     */
    const POLICIES = ["unassigned", "last-used", "primary-agent"];

    /** `todo`: routed and woken up right away. `backlog`: left alone. */
    const STATUSES = ["todo", "backlog"];

    /**
     * @param {string} policy
     * @param {string} paperclipPick - assignee Paperclip picked, the `last-used` result.
     * @param {{ recent: string, primary: string }} candidates
     * @returns {string} an assignee selection value, `""` for no assignee.
     */
    function resolveDefaultAssignee(policy, paperclipPick, candidates) {
      if (policy === "last-used") return paperclipPick;
      if (policy === "primary-agent") return candidates.primary;
      return "";
    }

    return {
      name: "@microvac/plugin-issue-defaults",
      inject: ["hooks"],
      POLICIES,
      STATUSES,
      /**
       * @param {{ hooks: { register(name: string, handler: (value: string, context: any) => string): () => void } }} ctx
       * @param {{ policy?: { get(): string | undefined }, status?: { get(): string | undefined } }} config
       */
      apply(ctx, config) {
        ctx.hooks.register("issue/default-assignee", (value, context) =>
          resolveDefaultAssignee(config.policy?.get() ?? "unassigned", value, context));
        ctx.hooks.register("issue/default-status", () => config.status?.get() ?? "todo");
      },
    };
  },
});
