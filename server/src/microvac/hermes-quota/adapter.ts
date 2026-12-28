/**
 * The one place the server binds to the Hermes adapter's quota surface
 * (ADR 0041). Everything else in `hermes-quota/` takes these through
 * `HermesQuotaAdapter`, so tests inject fakes and a moved export changes one
 * import specifier.
 */
import {
  hermesQuotaProfileForAgent,
  ensureFleetLinks,
  inferProviderFromModel,
  parseHermesQuotaSnapshot,
  readHermesQuotaSnapshot,
  readHermesQuotaIdentities,
  type HermesQuotaIdentity,
  type HermesQuotaSnapshot,
} from "@paperclipai/hermes-paperclip-adapter/server";

export type { HermesQuotaSnapshot };

export type HermesQuotaProfile = { hermesHome: string; hermesCommand: string };

export interface HermesQuotaAdapter {
  profileForAgent(adapterConfig: Record<string, unknown>): HermesQuotaProfile | null;
  ensureProfile?(config: Record<string, unknown>, profile: HermesQuotaProfile): Promise<unknown>;
  readSnapshot(profile: HermesQuotaProfile): Promise<HermesQuotaSnapshot | null>;
  readIdentities?(profile: HermesQuotaProfile): Promise<HermesQuotaIdentity[] | null>;
  parseSnapshot(value: unknown): HermesQuotaSnapshot | null;
  inferProviderFromModel(model: string): string | undefined;
}

export const hermesQuotaAdapter: HermesQuotaAdapter = {
  profileForAgent: (adapterConfig) => hermesQuotaProfileForAgent(adapterConfig),
  ensureProfile: (config, profile) => ensureFleetLinks(config, profile.hermesHome),
  readSnapshot: (profile) => readHermesQuotaSnapshot({ hermesHome: profile.hermesHome, hermesCommand: profile.hermesCommand }),
  readIdentities: (profile) => readHermesQuotaIdentities({ hermesHome: profile.hermesHome, hermesCommand: profile.hermesCommand }),
  parseSnapshot: (value) => parseHermesQuotaSnapshot(value),
  inferProviderFromModel: (model) => inferProviderFromModel(model),
};
