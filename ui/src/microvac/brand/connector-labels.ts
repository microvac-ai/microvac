import path from "node:path";
import { rewriteUserFacingText } from "./rebrand-source";

/** Upstream label of the connector catalog (`/apps`), and the label Microvac shows instead. */
export const UPSTREAM_CONNECTORS_LABEL = "Plugins";
export const CONNECTORS_LABEL = "Connectors";

/**
 * Upstream modules (relative to `ui/src`, POSIX separators) whose "Plugins"
 * label names the connector catalog. Only these modules are relabelled, so
 * "Plugins" keeps its meaning everywhere else (Settings > Plugins).
 * `connector-labels.test.ts` fails when upstream adds a "Plugins" label in a
 * module missing from this list.
 */
export const CONNECTOR_LABEL_FILES: readonly string[] = [
  "components/AppsSidebar.production.tsx",
  "components/AppsSidebar.tsx",
  "components/CoordinatorSidebar.tsx",
  "components/DesignSidebar.tsx",
  "components/Sidebar.production.tsx",
  "components/Sidebar.tsx",
  "components/ai-connections/AiConnectionPoolConnector.tsx",
  "features/connections/ConnectionSetupFlow.tsx",
  "pages/apps/AppDetail.tsx",
  "pages/apps/AppNotConnected.tsx",
  "pages/apps/AppsReview.tsx",
  "pages/apps/AssistantConnection.tsx",
  "pages/apps/Browse.tsx",
  "pages/apps/Connections.tsx",
  "pages/apps/PluginsHeader.tsx",
  "pages/apps/TailscaleConnector.tsx",
  "pages/apps/chat/ChatEndpointDetail.tsx",
  "pages/apps/chat/ChatEndpointSetup.tsx",
  "pages/apps/chat/GitHubChatSetup.tsx",
  "pages/apps/gateways/GatewayDetail.tsx",
  "pages/apps/gateways/GatewaysList.tsx",
];

/**
 * Upstream sentences that say "Plugins" but point at the plugin settings page
 * (they predate the upstream rename of Connectors to Plugins): kept as is.
 */
export const KEPT_PLUGINS_TEXTS: readonly string[] = [
  "This connection pool plugin is unavailable. Enable it in Plugins.",
  "Enable the connection pool plugin in Plugins.",
];

/**
 * Modules whose "Plugins" label is Microvac's own Settings > Plugins entry
 * (the settings navigation hooks): kept as is.
 */
export const PLUGIN_SETTINGS_LABEL_FILES: readonly string[] = [
  "components/CompanySettingsSidebar.production.tsx",
  "components/CompanySettingsSidebar.tsx",
  "components/access/CompanySettingsNav.tsx",
];

// A text that is only the label ("Plugins", or "Back to Plugins"), possibly
// quoted or surrounded by JSX whitespace.
const LABEL_PATTERN = /(?<=^["'`]?\s*(?:Back to )?)Plugins(?=\s*["'`]?$)/;

const LABEL_FILES = new Set(CONNECTOR_LABEL_FILES);

/** Path of `id` relative to `srcDir` with POSIX separators, or null when outside it. */
export function uiSourcePath(srcDir: string, id: string): string | null {
  const relative = path.relative(srcDir, id);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
}

/** True when `text` (a raw literal or JSX text) is exactly the connector catalog label. */
export function isConnectorsLabelText(text: string): boolean {
  return LABEL_PATTERN.test(text);
}

/** Relabels the connector catalog "Plugins" → "Connectors" in one listed upstream module. */
export function relabelConnectors(code: string, relativePath: string): string {
  if (!LABEL_FILES.has(relativePath)) return code;
  return rewriteUserFacingText(
    code,
    relativePath,
    UPSTREAM_CONNECTORS_LABEL,
    LABEL_PATTERN, // anchored to the whole text: one match at most
    CONNECTORS_LABEL,
  );
}
