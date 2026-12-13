import { describe, expect, it } from "vitest";
import { INSTANCE_FEATURE_KEYS, type InstanceFeatureKey } from "@paperclipai/shared";
import {
  APPEARANCE_INTERFACE_KEYS,
  CONNECTIONS_KEYS,
  DEVELOPER_KEYS,
  ENVIRONMENTS_KEYS,
  EXPERIMENTAL_KEYS,
  FEATURES_KEYS,
  SETTINGS_DESTINATIONS,
  getSettingDestination,
  getSettingDestinationRoute,
  keysForDestination,
} from "./settingsTaxonomy";

const EXPLICIT_GROUPS: Record<string, InstanceFeatureKey[]> = {
  appearance: APPEARANCE_INTERFACE_KEYS,
  environments: ENVIRONMENTS_KEYS,
  connections: CONNECTIONS_KEYS,
  features: FEATURES_KEYS,
  developer: DEVELOPER_KEYS,
  experimental: EXPERIMENTAL_KEYS,
};

describe("settings taxonomy (MON-1632)", () => {
  it("never places the same key in two destinations", () => {
    const seen = new Map<InstanceFeatureKey, string>();
    for (const [destination, keys] of Object.entries(EXPLICIT_GROUPS)) {
      for (const key of keys) {
        const owner = seen.get(key);
        expect(owner, `"${key}" is listed under both "${owner}" and "${destination}"`).toBeUndefined();
        seen.set(key, destination);
      }
    }
  });

  it("resolves every current InstanceFeatureKey to exactly one destination", () => {
    for (const key of INSTANCE_FEATURE_KEYS) {
      expect(SETTINGS_DESTINATIONS).toContain(getSettingDestination(key));
    }
  });

  it("defaults a key absent from every explicit list to Experimental", () => {
    const explicitlyPlaced = new Set(Object.values(EXPLICIT_GROUPS).flat());
    const unplacedKeys = INSTANCE_FEATURE_KEYS.filter((key) => !explicitlyPlaced.has(key));
    // A future upstream flag (not yet in any *_KEYS array) must still render
    // somewhere: it stays on Experimental rather than disappearing.
    for (const key of unplacedKeys) {
      expect(getSettingDestination(key)).toBe("experimental");
    }
  });

  it("keeps keysForDestination consistent with getSettingDestination", () => {
    for (const destination of SETTINGS_DESTINATIONS) {
      for (const key of keysForDestination(destination)) {
        expect(getSettingDestination(key)).toBe(destination);
      }
    }
  });

  it("matches the destination split validated by Antoine (MON-1632)", () => {
    expect(APPEARANCE_INTERFACE_KEYS.sort()).toEqual(
      [
        "enableStreamlinedUi",
        "enableCombinedInboxTasks",
        "enableClassicTaskInterface",
        "enableGoalsSidebarLink",
        "enableStatusCards",
        "enableExperimentalFileViewer",
        "enableLegacyComposerSubmit",
        "enableSimplifiedEnglishInteractions",
      ].sort(),
    );
    expect(ENVIRONMENTS_KEYS.sort()).toEqual(
      [
        "enableNativeRunner",
        "enableEnvironments",
        "enableIsolatedWorkspaces",
        "enableIsolatedWorkspacesByDefault",
        "enableManagedSandboxOnly",
      ].sort(),
    );
    expect(CONNECTIONS_KEYS.sort()).toEqual(
      [
        "enableChatConnectors",
        "enableMemoryConnectors",
        "enableGoogleWorkspaceConnector",
        "enableMcpTasks",
        "enableExternalObjects",
      ].sort(),
    );
    expect(FEATURES_KEYS.sort()).toEqual(
      [
        "enableDecisions",
        "enableCases",
        "enableSummaries",
        "enableResponsibilities",
        "enableConferenceRoomChat",
        "enableBuiltInAgents",
        "enableBetaSkills",
        "enableFastResponses",
        "enableIssuePlanDecompositions",
        "enableFirstTaskPlanProposal",
      ].sort(),
    );
    expect(DEVELOPER_KEYS.sort()).toEqual(
      [
        "enablePaperclipDeveloperMode",
        "enableServerInfoDebugView",
        "enableSmokeLab",
        "autoRestartDevServerWhenIdle",
      ].sort(),
    );
    expect(EXPERIMENTAL_KEYS.sort()).toEqual(
      [
        "enableMuse",
        "enableGrokBot",
        "enableOpenAiDot",
        "enableAntigravitySwarm",
        "enableCloudTrialInference",
      ].sort(),
    );
  });

  it("resolves no redirect route for a key still placed on Experimental (MON-1632.7)", () => {
    for (const key of EXPERIMENTAL_KEYS) {
      expect(getSettingDestinationRoute(key)).toBeNull();
    }
  });

  it("resolves the owning page's route for every moved key (MON-1632.7)", () => {
    for (const key of CONNECTIONS_KEYS) {
      expect(getSettingDestinationRoute(key)).toBe("/company/settings/connections");
    }
    for (const key of FEATURES_KEYS) {
      expect(getSettingDestinationRoute(key)).toBe("/company/settings/instance/features");
    }
    for (const key of DEVELOPER_KEYS) {
      expect(getSettingDestinationRoute(key)).toBe("/company/settings/instance/developer");
    }
  });
});
