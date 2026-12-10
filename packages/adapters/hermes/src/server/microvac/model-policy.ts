/**
 * Microvac model policy for Hermes agents (MON-1417).
 *
 * A run picks its model in this order: the mission's model (issue run
 * settings), the agent's default (its adapter config), then the Hermes
 * profile's default and the profile's own fallback chain. The agent's
 * `allowedModels` list filters every candidate, fallbacks included, and the
 * first admissible one starts the run (`-m`/`--provider`, per session). No
 * admissible candidate stops the run before Hermes starts.
 *
 * The profile is never written, so Hermes keeps the profile's fallback chain
 * during the run: a mid-run switch to a model outside the list cannot be
 * prevented, only detected afterwards from the session record.
 */

export interface ModelRef {
  model: string;
  /** Hermes provider id; null when the entry leaves it to Hermes. */
  provider: string | null;
}

export type ModelAllowlist =
  | { mode: "all" }
  | { mode: "selected"; entries: ModelRef[] };

export type ModelSource = "mission" | "agent" | "profile" | "profile_fallback";

export interface ModelCandidate extends ModelRef {
  source: ModelSource;
}

export interface ModelChoice {
  primary: ModelCandidate;
  warnings: string[];
}

export type ModelChainResult =
  | ({ ok: true } & ModelChoice)
  | { ok: false; errorCode: "hermes_model_not_allowed"; message: string; warnings: string[] };

export class ModelPolicyConfigError extends Error {
  readonly errorCode = "hermes_model_policy_invalid";
}

const SOURCE_LABEL: Record<ModelSource, string> = {
  mission: "mission model",
  agent: "agent default model",
  profile: "Hermes profile default model",
  profile_fallback: "Hermes profile fallback model",
};

/** Model ids that name no concrete model: Hermes resolves them from the profile. */
const PROFILE_ALIASES = new Set(["", "auto"]);

function clean(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseEntry(raw: unknown): ModelRef {
  if (typeof raw === "string") {
    const text = raw.trim();
    const separator = text.indexOf(":");
    if (separator > 0) {
      const provider = text.slice(0, separator).trim();
      const model = text.slice(separator + 1).trim();
      if (provider && model) return { provider, model };
    } else if (text && separator < 0) {
      return { provider: null, model: text };
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const entry = raw as Record<string, unknown>;
    const model = clean(entry.model);
    if (model) return { model, provider: clean(entry.provider) };
  }
  throw new ModelPolicyConfigError(
    `Invalid allowedModels entry ${JSON.stringify(raw)}: use "provider:model", "model" or { "provider", "model" }.`,
  );
}

/**
 * Reads the agent's `allowedModels` setting. Absent, blank, `"*"` or `"all"`
 * allows every model Hermes offers; a list (or text with one entry per line
 * or comma, as the settings form saves it) allows only its entries, and an
 * empty list allows none. Anything else is a configuration error: the run
 * stops rather than guess a policy.
 */
export function parseModelAllowlist(value: unknown): ModelAllowlist {
  if (value === undefined || value === null) return { mode: "all" };
  if (typeof value === "string") {
    const text = value.trim();
    if (!text || ["*", "all"].includes(text.toLowerCase())) return { mode: "all" };
    return { mode: "selected", entries: text.split(/[\n,]/).map((line) => line.trim()).filter(Boolean).map(parseEntry) };
  }
  if (Array.isArray(value)) return { mode: "selected", entries: value.map(parseEntry) };
  throw new ModelPolicyConfigError(
    `Invalid allowedModels ${JSON.stringify(value)}: use "all" or a list of models.`,
  );
}

function sameText(a: string | null, b: string | null): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}

/** An entry without provider allows the model on any provider. */
export function isModelAllowed(allowlist: ModelAllowlist, ref: ModelRef): boolean {
  if (allowlist.mode === "all") return true;
  return allowlist.entries.some(
    (entry) => sameText(entry.model, ref.model) && (entry.provider === null || sameText(entry.provider, ref.provider)),
  );
}

export function describeModel(ref: ModelRef): string {
  return ref.provider ? `${ref.provider}:${ref.model}` : ref.model;
}

function key(ref: ModelRef): string {
  return `${(ref.provider ?? "").toLowerCase()}|${ref.model.toLowerCase()}`;
}

export interface ModelChainInput {
  mission: ModelRef | null;
  agent: ModelRef | null;
  profile: ModelRef | null;
  profileFallbacks: ModelRef[];
  allowlist: ModelAllowlist;
}

/**
 * Orders the candidates, drops duplicates and models outside the allowlist,
 * and explains each skipped candidate in a warning.
 */
export function resolveModelChain(input: ModelChainInput): ModelChainResult {
  const ordered: ModelCandidate[] = [];
  const push = (source: ModelSource, ref: ModelRef | null) => {
    if (ref && !PROFILE_ALIASES.has(ref.model.toLowerCase())) ordered.push({ ...ref, source });
  };
  push("mission", input.mission);
  push("agent", input.agent);
  push("profile", input.profile);
  for (const ref of input.profileFallbacks) push("profile_fallback", ref);

  const seen = new Set<string>();
  const checked: ModelCandidate[] = [];
  const admissible: ModelCandidate[] = [];
  const warnings: string[] = [];
  for (const candidate of ordered) {
    const id = key(candidate);
    if (seen.has(id)) continue;
    seen.add(id);
    checked.push(candidate);
    if (!isModelAllowed(input.allowlist, candidate)) {
      warnings.push(
        `Skipped the ${SOURCE_LABEL[candidate.source]} ${describeModel(candidate)}: it is not in this agent's allowed models.`,
      );
      continue;
    }
    admissible.push(candidate);
  }

  const [primary] = admissible;
  if (!primary) {
    const tried = checked.length ? checked.map(describeModel).join(", ") : "none";
    return {
      ok: false,
      errorCode: "hermes_model_not_allowed",
      message: `No admissible model for this run: none of the candidates (${tried}) is in this agent's allowed models. The run stops without starting Hermes.`,
      warnings,
    };
  }
  const first = ordered[0];
  if (first && key(first) !== key(primary)) {
    warnings.push(
      `Falling back from the ${SOURCE_LABEL[first.source]} ${describeModel(first)} to the ${SOURCE_LABEL[primary.source]} ${describeModel(primary)}.`,
    );
  }
  const unguarded = input.profileFallbacks.filter((ref) => !isModelAllowed(input.allowlist, ref));
  if (unguarded.length) {
    warnings.push(
      `Hermes reads its fallback chain from the profile and may still switch to ${unguarded.map(describeModel).join(", ")} mid-run; Microvac checks the model after the run and fails it if so.`,
    );
  }
  return { ok: true, primary, warnings };
}

/**
 * Compares the model a session really ran on with the one Microvac started.
 * A switch is a Hermes fallback: always worth a warning, and an error when
 * the model it switched to is outside the allowlist.
 */
export function checkSessionModel(
  allowlist: ModelAllowlist,
  started: ModelRef,
  actual: ModelRef,
): { warning: string | null; violation: string | null } {
  const switched = !sameText(started.model, actual.model)
    || (started.provider !== null && actual.provider !== null && !sameText(started.provider, actual.provider));
  if (!switched) return { warning: null, violation: null };
  const warning = `Hermes fell back from ${describeModel(started)} to ${describeModel(actual)} during the run.`;
  const violation = isModelAllowed(allowlist, actual)
    ? null
    : `Hermes fell back to ${describeModel(actual)}, which is not in this agent's allowed models. The run fails and is not replayed.`;
  return { warning, violation };
}
