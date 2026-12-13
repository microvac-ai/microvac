import type { InstanceFeatureKey } from "@paperclipai/shared";

/**
 * Single source of truth for which Settings page renders which experimental
 * toggle (MON-1632). The `/instance/settings/experimental` API and storage
 * are unchanged: this module only decides where each flag's card is drawn.
 *
 * A flag not listed in any `*_KEYS` array below falls back to
 * `"experimental"` — the Expérimental page keeps showing it — so a flag
 * added by an upstream sync never goes missing. See
 * `settingsTaxonomy.test.ts` for the exhaustiveness and no-duplicate checks.
 */
export const SETTINGS_DESTINATIONS = [
  "appearance",
  "environments",
  "connections",
  "features",
  "developer",
  "experimental",
] as const;

export type SettingsDestination = (typeof SETTINGS_DESTINATIONS)[number];

/** Settings > Appearance > Interface ("applies to the whole instance"). */
export const APPEARANCE_INTERFACE_KEYS: InstanceFeatureKey[] = [
  "enableStreamlinedUi",
  "enableCombinedInboxTasks",
  "enableClassicTaskInterface",
  "enableGoalsSidebarLink",
  "enableStatusCards",
  "enableExperimentalFileViewer",
  "enableLegacyComposerSubmit",
  "enableSimplifiedEnglishInteractions",
];

/** Settings > Environments. */
export const ENVIRONMENTS_KEYS: InstanceFeatureKey[] = [
  "enableNativeRunner",
  "enableEnvironments",
  "enableIsolatedWorkspaces",
  "enableIsolatedWorkspacesByDefault",
  "enableManagedSandboxOnly",
];

/** Settings > Connections. */
export const CONNECTIONS_KEYS: InstanceFeatureKey[] = [
  "enableChatConnectors",
  "enableMemoryConnectors",
  "enableGoogleWorkspaceConnector",
  "enableMcpTasks",
  "enableExternalObjects",
];

/** Settings > Features (new page). */
export const FEATURES_KEYS: InstanceFeatureKey[] = [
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
];

/** Settings > Developer (new page). */
export const DEVELOPER_KEYS: InstanceFeatureKey[] = [
  "enablePaperclipDeveloperMode",
  "enableServerInfoDebugView",
  "enableSmokeLab",
  "autoRestartDevServerWhenIdle",
];

/**
 * Settings > Experimental, reduced to flags with no steadier home yet.
 * Everything else not listed here or above also lands here by default.
 */
export const EXPERIMENTAL_KEYS: InstanceFeatureKey[] = [
  "enableMuse",
  "enableGrokBot",
  "enableOpenAiDot",
  "enableAntigravitySwarm",
  "enableCloudTrialInference",
];

const EXPLICIT_DESTINATION_KEYS: Record<Exclude<SettingsDestination, "experimental">, InstanceFeatureKey[]> = {
  appearance: APPEARANCE_INTERFACE_KEYS,
  environments: ENVIRONMENTS_KEYS,
  connections: CONNECTIONS_KEYS,
  features: FEATURES_KEYS,
  developer: DEVELOPER_KEYS,
};

const DESTINATION_BY_KEY: Map<InstanceFeatureKey, SettingsDestination> = new Map();
for (const [destination, keys] of Object.entries(EXPLICIT_DESTINATION_KEYS) as [
  Exclude<SettingsDestination, "experimental">,
  InstanceFeatureKey[],
][]) {
  for (const key of keys) {
    DESTINATION_BY_KEY.set(key, destination);
  }
}
for (const key of EXPERIMENTAL_KEYS) {
  DESTINATION_BY_KEY.set(key, "experimental");
}

/**
 * Resolve which Settings page should render the toggle for `key`. Keys with
 * no explicit placement (including any flag Core adds later) default to
 * `"experimental"`.
 */
export function getSettingDestination(key: InstanceFeatureKey): SettingsDestination {
  return DESTINATION_BY_KEY.get(key) ?? "experimental";
}

/** All keys explicitly routed to `destination` (excludes default fallbacks). */
export function keysForDestination(destination: SettingsDestination): InstanceFeatureKey[] {
  if (destination === "experimental") return EXPERIMENTAL_KEYS;
  return EXPLICIT_DESTINATION_KEYS[destination];
}

/**
 * Route each destination's settings page, for redirecting a bookmarked
 * `#experimental-<key>` anchor (MON-1632.7) to wherever the taxonomy now
 * places that key. `experimental` has no entry: a key still routed there
 * needs no redirect.
 */
const SETTINGS_DESTINATION_ROUTES: Record<Exclude<SettingsDestination, "experimental">, string> = {
  appearance: "/company/settings/appearance",
  environments: "/company/settings/instance/environments",
  connections: "/company/settings/connections",
  features: "/company/settings/instance/features",
  developer: "/company/settings/instance/developer",
};

/**
 * Route to redirect a moved key's old `#experimental-<key>` anchor to, or
 * `null` when the key is still placed on the Experimental page itself.
 */
export function getSettingDestinationRoute(key: InstanceFeatureKey): string | null {
  const destination = getSettingDestination(key);
  if (destination === "experimental") return null;
  return SETTINGS_DESTINATION_ROUTES[destination];
}
