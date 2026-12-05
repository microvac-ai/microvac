import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";

const PLUGIN_NAME = "agent-live-watch";

/**
 * Worker for the agent live-watch plugin (MON-1233).
 *
 * No worker-side state or data registration is needed: the UI tab reads the
 * issue's `executionRunId` and live run output directly through the host's
 * existing `useAgentRunWatch` SDK hook, which reuses the host's own
 * live-transcript channel (same authorization/redaction as the host app) —
 * no separate transport for this plugin to operate.
 */
const plugin = definePlugin({
  async setup(ctx) {
    ctx.logger.info(`${PLUGIN_NAME} plugin setup complete`);
  },

  async onHealth() {
    return { status: "ok", message: `${PLUGIN_NAME} plugin ready` };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
