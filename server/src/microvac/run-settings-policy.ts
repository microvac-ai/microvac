import { unprocessable } from "../errors.js";
import { applyHook } from "./kernel/hooks.js";

/**
 * Hook point through which a plugin restricts the run settings an agent puts
 * on a task (ADR 0016: the `task-routing` plugin's model allowlist). Only
 * agents are checked; board users are never limited. Without a handler (no
 * plugin, or a company without an allowlist) every value is allowed.
 */
declare module "./kernel/hooks.js" {
  interface HookPoints {
    "issue.runSettings.check": {
      value: RunSettingsVerdict;
      context: RunSettingsCheckContext;
    };
  }
}

/** The model and effort a task's run settings pick; `null` when they leave it to the agent. */
export interface RunSettingsChoice {
  model: string | null;
  effort: string | null;
}

export interface AllowedRunSettings {
  model: string;
  effort: string | null;
  whenToUse?: string;
}

export type RunSettingsVerdict =
  | { status: "allowed" }
  | { status: "rejected"; message: string; allowed: AllowedRunSettings[] };

export interface RunSettingsCheckContext {
  companyId: string;
  agentId: string | null;
  /** The task's assignee once the write applies; null when unknown or not an agent id. */
  assigneeAgentId: string | null;
  runSettings: RunSettingsChoice;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same keys `runSettingsTrace` reads, in the same order. */
const EFFORT_KEYS = ["modelReasoningEffort", "reasoningEffort", "effort", "thinking", "variant"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The model and effort `assigneeAdapterOverrides` sets, or null when it sets
 * neither (other overrides, such as a workspace strategy, are not run settings).
 */
export function runSettingsChoice(overrides: unknown): RunSettingsChoice | null {
  if (!isRecord(overrides) || !isRecord(overrides.adapterConfig)) return null;
  const config = overrides.adapterConfig;
  const model = typeof config.model === "string" && config.model.trim() ? config.model.trim() : null;
  let effort: string | null = null;
  for (const key of EFFORT_KEYS) {
    const value = config[key];
    if (typeof value === "string" && value.trim()) {
      effort = value.trim();
      break;
    }
  }
  return model || effort ? { model, effort } : null;
}

interface RunSettingsActor {
  actor: { type: string; agentId?: string | null };
}

/**
 * Refuses with 422, listing the allowed entries, run settings an agent sets
 * outside its company's allowlist. Call it wherever a request body can carry
 * `assigneeAdapterOverrides` on an issue create or update.
 */
export async function assertAgentRunSettingsAllowed(
  req: RunSettingsActor,
  companyId: string,
  overrides: unknown,
  assigneeAgentId?: unknown,
): Promise<void> {
  if (req.actor.type !== "agent") return;
  const runSettings = runSettingsChoice(overrides);
  if (!runSettings) return;
  const assignee = typeof assigneeAgentId === "string" && UUID.test(assigneeAgentId) ? assigneeAgentId : null;
  const verdict = await applyHook(
    "issue.runSettings.check",
    { status: "allowed" },
    { companyId, agentId: req.actor.agentId ?? null, assigneeAgentId: assignee, runSettings },
  );
  if (verdict.status === "rejected") {
    throw unprocessable(verdict.message, { code: "run_settings_not_allowed", allowed: verdict.allowed });
  }
}
