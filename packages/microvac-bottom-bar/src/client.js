// @ts-check
/**
 * Client face of the `bottom-bar` plugin, in the page module loader's format
 * (`dsh-client-modules` serves it under `/plugins` as is). It gives the
 * instance layout, the host face's volatile `entries` field, to the page's
 * bottom bar registry; the registry follows the synced value as it changes
 * and drops it when the plugin stops.
 */
window.__ModuleLoader__.load({
  id: "@microvac/plugin-bottom-bar",
  factory: () => ({
    name: "@microvac/plugin-bottom-bar",
    inject: ["bottomBar"],
    /**
     * @param {{ bottomBar: { arrange(source: { get(): string | undefined, subscribe?(listener: () => void): () => void }): () => void } }} ctx
     * @param {{ entries?: { get(): string | undefined, subscribe?(listener: () => void): () => void } }} config
     */
    apply(ctx, config) {
      // A peer without the owner's values reads no layout: the upstream bar.
      ctx.bottomBar.arrange(config.entries ?? { get: () => undefined });
    },
  }),
});
