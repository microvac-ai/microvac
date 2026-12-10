/**
 * Applies the Microvac model policy to one Hermes run (MON-1417): picks the
 * model the run starts on, and checks afterwards the model it really ran on.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import {
  checkSessionModel,
  ModelPolicyConfigError,
  parseModelAllowlist,
  resolveModelChain,
  type ModelAllowlist,
  type ModelRef,
} from "./model-policy.js";
import {
  readHermesProfileModels,
  readSessionModel,
  resolveAlias,
  type HermesProfileModels,
} from "./hermes-profile-models.js";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The Hermes install Microvac runs against: its `HERMES_HOME`, else Hermes's default. */
export function hermesInstallRoot(): string {
  return text(process.env.HERMES_HOME) ?? join(homedir(), ".hermes");
}

/** The profile a run uses: `HERMES_HOME` from the agent's env, else the install root. */
export function runHermesHome(config: Record<string, unknown>): string {
  const env = config.env && typeof config.env === "object" ? config.env as Record<string, unknown> : {};
  const binding = env.HERMES_HOME;
  const value = binding && typeof binding === "object" && "value" in binding ? (binding as { value?: unknown }).value : binding;
  return text(value) ?? hermesInstallRoot();
}

export interface RunModelPlan {
  ok: true;
  /** Replaces the configured model and provider; null keeps them as configured. */
  override: ModelRef | null;
  /** The model the run starts on, aliases resolved, for the post-run check. */
  started: ModelRef | null;
  allowlist: ModelAllowlist;
  warnings: string[];
}

export interface RunModelRefusal {
  ok: false;
  errorCode: string;
  message: string;
  warnings: string[];
}

/**
 * `config` is the run's resolved adapter config (the mission's model already
 * applied); `agentConfig` is the agent's own. A model that differs between
 * them is the mission's choice.
 */
export async function planRunModel(input: {
  config: Record<string, unknown>;
  agentConfig: Record<string, unknown> | null | undefined;
  hermesHome: string;
}): Promise<RunModelPlan | RunModelRefusal> {
  let allowlist: ModelAllowlist;
  try {
    // The agent's own setting: a mission's run settings cannot widen it.
    allowlist = parseModelAllowlist(input.agentConfig?.allowedModels);
  } catch (err) {
    if (err instanceof ModelPolicyConfigError) return { ok: false, errorCode: err.errorCode, message: err.message, warnings: [] };
    throw err;
  }

  const warnings: string[] = [];
  let profile: HermesProfileModels = { defaultModel: null, fallbacks: [], aliases: new Map() };
  try {
    profile = await readHermesProfileModels(input.hermesHome);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (allowlist.mode === "selected") {
      return {
        ok: false,
        errorCode: "hermes_profile_unreadable",
        message: `Cannot check this agent's allowed models: the Hermes profile config in ${input.hermesHome} is unreadable (${reason}). The run stops without starting Hermes.`,
        warnings,
      };
    }
    warnings.push(`Could not read the Hermes profile config in ${input.hermesHome} (${reason}).`);
  }

  const requestedModel = text(input.config.model);
  const requested = requestedModel ? { model: requestedModel, provider: text(input.config.provider) } : null;
  const agentModel = text(input.agentConfig?.model);
  const agent = agentModel ? { model: agentModel, provider: text(input.agentConfig?.provider) } : null;
  const isMission = requested !== null && agent !== null && requested.model !== agent.model;
  const resolve = (ref: ModelRef | null) => (ref ? resolveAlias(profile, ref) : null);

  const chain = resolveModelChain({
    mission: isMission ? resolve(requested) : null,
    agent: isMission ? resolve(agent) : resolve(requested),
    profile: profile.defaultModel,
    profileFallbacks: profile.fallbacks,
    allowlist,
  });
  warnings.push(...chain.warnings);
  if (!chain.ok) {
    // With every model allowed, a run with nothing to name still lets Hermes pick.
    if (allowlist.mode === "all") return { ok: true, override: null, started: null, allowlist, warnings };
    return { ok: false, errorCode: chain.errorCode, message: chain.message, warnings };
  }

  const first = resolve(requested);
  // Without a list, the configured model always starts: Hermes resolves it as before.
  const keepsConfigured = allowlist.mode === "all" || first !== null
    && first.model.toLowerCase() === chain.primary.model.toLowerCase()
    && (first.provider ?? "").toLowerCase() === (chain.primary.provider ?? "").toLowerCase();
  const override = keepsConfigured ? null : { model: chain.primary.model, provider: chain.primary.provider };
  return { ok: true, override, started: chain.primary, allowlist, warnings };
}

/**
 * After the run: the model the session really ran on. Returns the warnings to
 * log and, when Hermes fell back to a model outside the list, the violation
 * that fails the run.
 */
export function verifyRunModel(input: {
  hermesHome: string;
  sessionId: string;
  started: ModelRef;
  allowlist: ModelAllowlist;
}): { warnings: string[]; violation: string | null } {
  let actual;
  try {
    actual = readSessionModel(input.hermesHome, input.sessionId);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { warnings: [`Could not read the model session ${input.sessionId} ran on (${reason}).`], violation: null };
  }
  if (!actual) {
    return { warnings: [`Session ${input.sessionId} is not in the Hermes profile's state.db: its model is unverified.`], violation: null };
  }
  const { warning, violation } = checkSessionModel(input.allowlist, input.started, actual);
  return { warnings: warning ? [warning] : [], violation };
}
