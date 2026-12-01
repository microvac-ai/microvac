import type { AdapterRunSettingsCatalog } from "@paperclipai/adapter-utils";

/** Levels `hermes chat --reasoning` accepts (Hermes Agent v0.23). */
export const HERMES_REASONING_LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;

export type HermesReasoningLevel = (typeof HERMES_REASONING_LEVELS)[number];

/**
 * Hermes takes any model and applies `--reasoning` to all of them. `provider`
 * belongs to the agent's model: an issue on another model lets Hermes resolve
 * the provider unless it sets one.
 */
export const hermesRunSettings: AdapterRunSettingsCatalog = {
  effortKey: "reasoningEffort",
  efforts: () => HERMES_REASONING_LEVELS,
  modelScopedKeys: ["provider"],
};
