/**
 * Read-only access to the Hermes profile a run uses (MON-1417): its default
 * model and fallback chain from `config.yaml`, and the model a finished
 * session really ran on from `state.db`. Microvac never writes either file.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parse as parseYaml } from "yaml";
import type { ModelRef } from "./model-policy.js";

export interface HermesProfileModels {
  defaultModel: ModelRef | null;
  fallbacks: ModelRef[];
  /** `model_aliases`: name → the model and provider Hermes runs for `-m <name>`. */
  aliases: Map<string, ModelRef>;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function toRef(raw: unknown): ModelRef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const model = text(entry.model);
  return model ? { model, provider: text(entry.provider) } : null;
}

/** Hermes reads `fallback_providers`, then the legacy `fallback_model` (one entry or a list). */
function fallbackChain(config: Record<string, unknown>): ModelRef[] {
  const raw = Array.isArray(config.fallback_providers) && config.fallback_providers.length
    ? config.fallback_providers
    : config.fallback_model;
  const entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return entries.map(toRef).filter((ref): ref is ModelRef => ref !== null);
}

export function parseHermesProfileModels(content: string): HermesProfileModels {
  const parsed: unknown = parseYaml(content);
  const config = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  const model = config.model;
  let defaultModel: ModelRef | null = null;
  if (typeof model === "string") {
    defaultModel = text(model) ? { model: model.trim(), provider: null } : null;
  } else if (model && typeof model === "object" && !Array.isArray(model)) {
    const section = model as Record<string, unknown>;
    const name = text(section.default) ?? text(section.model);
    defaultModel = name ? { model: name, provider: text(section.provider) } : null;
  }
  const aliases = new Map<string, ModelRef>();
  const table = config.model_aliases;
  if (table && typeof table === "object" && !Array.isArray(table)) {
    for (const [name, entry] of Object.entries(table)) {
      const ref = toRef(entry);
      if (ref && name.trim()) aliases.set(name.trim().toLowerCase(), ref);
    }
  }
  return { defaultModel, fallbacks: fallbackChain(config), aliases };
}

/** What Hermes runs for a requested model: its alias target, else the request itself. */
export function resolveAlias(profile: HermesProfileModels, ref: ModelRef): ModelRef {
  const target = profile.aliases.get(ref.model.toLowerCase());
  return target ? { model: target.model, provider: ref.provider ?? target.provider } : ref;
}

/** Every model the profile names: default, fallbacks and alias targets, without duplicates. */
export function profileModelChoices(profile: HermesProfileModels): ModelRef[] {
  const seen = new Set<string>();
  const out: ModelRef[] = [];
  for (const ref of [profile.defaultModel, ...profile.fallbacks, ...profile.aliases.values()]) {
    if (!ref) continue;
    const id = `${ref.provider ?? ""}|${ref.model}`.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(ref);
  }
  return out;
}

/** A missing profile config is an empty profile; a malformed one throws. */
export async function readHermesProfileModels(hermesHome: string): Promise<HermesProfileModels> {
  let content: string;
  try {
    content = await readFile(join(hermesHome, "config.yaml"), "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { defaultModel: null, fallbacks: [], aliases: new Map() };
    throw err;
  }
  return parseHermesProfileModels(content);
}

/**
 * Model discovery for the settings and run-settings pickers: every model the
 * Hermes install names in its root config and its profiles' configs. Ids are
 * the names `hermes chat -m` takes; a profile that cannot be read is skipped.
 */
export async function listHermesModels(hermesRoot: string): Promise<Array<{ id: string; label: string }>> {
  const homes = [hermesRoot];
  try {
    const profiles = await readdir(join(hermesRoot, "profiles"), { withFileTypes: true });
    homes.push(...profiles.filter((entry) => entry.isDirectory()).map((entry) => join(hermesRoot, "profiles", entry.name)).sort());
  } catch {
    // An install without profiles lists its root config only.
  }
  const byId = new Map<string, Set<string>>();
  for (const home of homes) {
    let profile: HermesProfileModels;
    try {
      profile = await readHermesProfileModels(home);
    } catch {
      continue;
    }
    for (const ref of profileModelChoices(profile)) {
      const providers = byId.get(ref.model) ?? new Set<string>();
      if (ref.provider) providers.add(ref.provider);
      byId.set(ref.model, providers);
    }
  }
  return [...byId.entries()].map(([id, providers]) => ({
    id,
    label: providers.size ? `${id} (${[...providers].sort().join(", ")})` : id,
  }));
}

export interface SessionModel extends ModelRef {
  fallbackActive: boolean;
}

/**
 * The model and provider a Hermes session last ran on, from the profile's
 * `state.db` (opened read-only). Null when the session is not recorded.
 */
export function readSessionModel(hermesHome: string, sessionId: string): SessionModel | null {
  const db = new DatabaseSync(join(hermesHome, "state.db"), { readOnly: true });
  try {
    const row = db
      .prepare("SELECT model, billing_provider, model_config FROM sessions WHERE id = ?")
      .get(sessionId) as { model: unknown; billing_provider: unknown; model_config: unknown } | undefined;
    if (!row) return null;
    let runtime: Record<string, unknown> = {};
    if (typeof row.model_config === "string" && row.model_config) {
      const config = JSON.parse(row.model_config) as Record<string, unknown>;
      const value = config.gateway_runtime;
      if (value && typeof value === "object" && !Array.isArray(value)) runtime = value as Record<string, unknown>;
    }
    const model = text(runtime.model) ?? text(row.model);
    if (!model) return null;
    return {
      model,
      provider: text(runtime.provider) ?? text(row.billing_provider),
      fallbackActive: runtime.fallback_active === true,
    };
  } finally {
    db.close();
  }
}
