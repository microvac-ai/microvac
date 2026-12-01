/**
 * Run settings: the adapter config an issue sets for its own runs. They are
 * merged over the agent's config for that run only; the agent's config is
 * never written.
 */

/** `*` (every key) or the keys an issue may set. */
export type TaskOverrideKeys = "*" | ReadonlySet<string>;

/** Reads `MICROVAC_TASK_OVERRIDE_KEYS`: comma-separated keys, default `*`. */
export function taskOverrideKeysFromEnv(value: string | undefined): TaskOverrideKeys {
  if (value === undefined || value.trim() === "*") return "*";
  return new Set(value.split(",").map((key) => key.trim()).filter(Boolean));
}

export interface TaskRunConfigContext {
  /**
   * Agent keys that describe the agent's model (Hermes: `provider`). When the
   * issue picks another model without setting them, they are left out so the
   * adapter resolves them for the new model.
   */
  modelScopedKeys?: readonly string[];
  allowedKeys?: TaskOverrideKeys;
}

export function resolveTaskRunConfig(
  agentConfig: Record<string, unknown>,
  issueOverrides: Record<string, unknown> | null | undefined,
  ctx: TaskRunConfigContext = {},
): Record<string, unknown> {
  const allowed = ctx.allowedKeys ?? taskOverrideKeysFromEnv(process.env.MICROVAC_TASK_OVERRIDE_KEYS);
  const overrides = Object.fromEntries(
    Object.entries(issueOverrides ?? {}).filter(([key]) => allowed === "*" || allowed.has(key)),
  );
  const resolved = { ...agentConfig, ...overrides };
  const modelChanged = typeof overrides.model === "string" && overrides.model !== agentConfig.model;
  if (modelChanged) {
    for (const key of ctx.modelScopedKeys ?? []) {
      if (!(key in overrides)) delete resolved[key];
    }
  }
  return resolved;
}

const KNOWN_EFFORT_KEYS = ["modelReasoningEffort", "reasoningEffort", "effort", "thinking", "variant"];

export interface RunSettingsTrace {
  model: string | null;
  effort: string | null;
  effortKey: string | null;
}

/**
 * The model and effort a run hands to its adapter, recorded on the run's
 * context snapshot (`paperclipRunSettings`). `effortKey` comes from the
 * adapter's run settings catalog; without one, the known effort keys are read.
 */
export function runSettingsTrace(config: Record<string, unknown>, effortKey: string | undefined): RunSettingsTrace {
  const model = typeof config.model === "string" && config.model ? config.model : null;
  for (const key of effortKey ? [effortKey] : KNOWN_EFFORT_KEYS) {
    const effort = config[key];
    if (typeof effort === "string" && effort) return { model, effort, effortKey: key };
  }
  return { model, effort: null, effortKey: null };
}
