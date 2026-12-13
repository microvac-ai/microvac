import { logger } from "../../middleware/logger.js";
import { runSettingsChoice } from "../run-settings-policy.js";
import type { TaskModeRunSettings } from "./hooks.js";
import { taskModeDefinition } from "./registry.js";

/**
 * Hook point of task creation and mode changes (ADR 0031): a task entering a
 * mode that fills `runSettings` gets them as native run settings
 * (`assigneeAdapterOverrides.adapterConfig`), unless it already has run
 * settings: a human's choice, or task routing's, wins.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The mode's run settings for a task of the company, or null. Errors are logged, never raised. */
export function taskModeRunSettings(companyId: string, workMode: string | null | undefined): TaskModeRunSettings | null {
  const hook = taskModeDefinition(workMode)?.hooks?.runSettings;
  if (!hook || !workMode) return null;
  try {
    const settings = hook({ companyId, workMode });
    return settings && typeof settings.model === "string" && settings.model.trim() ? settings : null;
  } catch (error) {
    logger.warn({ workMode, error }, "Task mode run settings failed; the task keeps its own");
    return null;
  }
}

/**
 * The run settings keys a mode writes: the shape task routing writes for an
 * allowlist entry (`adapterConfigFor` in `@microvac/plugin-task-routing`).
 * Hermes reads `reasoningEffort`, and `provider` over the agent's own.
 */
export function modeAdapterConfig(settings: TaskModeRunSettings): Record<string, unknown> {
  return {
    model: settings.model.trim(),
    ...(settings.effort ? { reasoningEffort: settings.effort } : {}),
    ...(settings.provider ? { provider: settings.provider } : {}),
  };
}

/**
 * The task's `assigneeAdapterOverrides` once it enters `workMode`, or
 * undefined to keep `overrides`: the mode imposes nothing, or the task
 * already has run settings (a model or an effort). Other overrides (a
 * workspace choice, other adapter keys) are kept.
 */
export function withTaskModeRunSettings(
  companyId: string,
  workMode: string | null | undefined,
  overrides: unknown,
): Record<string, unknown> | undefined {
  if (runSettingsChoice(overrides) !== null) return undefined;
  const settings = taskModeRunSettings(companyId, workMode);
  if (!settings) return undefined;
  const current = isRecord(overrides) ? overrides : {};
  const adapterConfig = isRecord(current.adapterConfig) ? current.adapterConfig : {};
  return { ...current, adapterConfig: { ...adapterConfig, ...modeAdapterConfig(settings) } };
}
