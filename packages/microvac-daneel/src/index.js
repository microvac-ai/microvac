// @ts-check
/**
 * Daneel, the company's configuration agent (Microvac ADR 0013). A trusted
 * plugin: while it runs, the agent recorded in the company's Daneel
 * registry (`microvac-daneel.json`, managed server-side, unchanged by this
 * plugin) is an implicit holder of Configure Microvac, through the kernel
 * `daneelPort` the plugin opens in its own context (MON-1837, MON-1839): the
 * port runs only while the plugin does. On by default:
 *
 *     # microvac.yml
 *     - id: daneel
 *       name: "@microvac/plugin-daneel"
 *       config:
 *         codeChangeAssignee: ""        # optional; issue/agent id for code-change requests
 *         defaultAdapterType: hermes_local  # optional
 */

export const name = "@microvac/plugin-daneel";

export const inject = ["microvacPorts"];

/**
 * @typedef {{ activate(config: { codeChangeAssignee: string, defaultAdapterType: string }): () => void }} DaneelPortHandle
 * @typedef {{
 *   microvacPorts: { open(name: "daneelPort"): DaneelPortHandle },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} DaneelContext
 * @typedef {{ codeChangeAssignee?: string, defaultAdapterType?: string }} DaneelConfig
 */

/**
 * @param {DaneelContext} ctx
 * @param {DaneelConfig} [config]
 */
export function apply(ctx, config = {}) {
  // The port is opened in the plugin's context: it runs only while the plugin does.
  const port = ctx.microvacPorts.open("daneelPort");
  ctx.effect(
    () =>
      port.activate({
        codeChangeAssignee: config.codeChangeAssignee ?? "",
        defaultAdapterType: config.defaultAdapterType ?? "hermes_local",
      }),
    name,
  );
}
