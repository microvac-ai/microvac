import { t as T } from "@/i18n";
/** Presentation metadata only. Each provider will have its own catalog entry and connection. */
export type RemoteMcpProviderId = "zapier" | "arcade" | "composio" | "executor";

export interface RemoteMcpProvider {
  id: RemoteMcpProviderId;
  name: string;
  description: string;
  instructions: string[];
  setupUrl: string;
  dashboardUrl: string;
  defaultUrl: string;
  placeholder: string;
  urlHelp: string;
  authHelp: string;
  supportsBrowserAuth: boolean;
}

export const remoteMcpProviders: Record<RemoteMcpProviderId, RemoteMcpProvider> = {
  zapier: {
    id: "zapier", name: "Zapier", supportsBrowserAuth: false,
    get description() { return T("features.connections.remoteMcp.providers.useTheAppsAnd"); },
    instructions: ["Create an MCP server in Zapier and choose Other as the client.", "Connect your apps and select the actions to expose.", "Open Connect, generate a token, and copy the full server URL."],
    setupUrl: "https://docs.zapier.com/mcp/get-started/connect/other",
    dashboardUrl: "https://mcp.zapier.com",
    defaultUrl: "", get placeholder() { return T("features.connections.remoteMcp.providers.pasteTheFullUrl"); },
    get urlHelp() { return T("features.connections.remoteMcp.providers.theFullServerUrl"); },
    get authHelp() { return T("features.connections.remoteMcp.providers.forASeparateToken"); },
  },
  arcade: {
    id: "arcade", name: "Arcade", supportsBrowserAuth: true,
    get description() { return T("features.connections.remoteMcp.providers.useTheToolsExposed"); },
    instructions: ["Create a gateway in Arcade and select its tools.", "Choose its User Source and copy the gateway URL.", "Paste the URL here, then sign in when prompted."],
    setupUrl: "https://docs.arcade.dev/en/operate/governance/mcp-gateways",
    dashboardUrl: "https://app.arcade.dev",
    defaultUrl: "", placeholder: "https://api.arcade.dev/mcp/your-gateway",
    get urlHelp() { return T("features.connections.remoteMcp.providers.copyTheMcpGateway"); },
    get authHelp() { return T("features.connections.remoteMcp.providers.forArcadeHeadersUse"); },
  },
  composio: {
    id: "composio", name: "Composio", supportsBrowserAuth: true,
    get description() { return T("features.connections.remoteMcp.providers.discoverAndUseYour"); },
    instructions: ["Connect to Composio and sign in with your account.", "Connect underlying apps in Composio when prompted."],
    setupUrl: "https://docs.composio.dev/docs/composio-connect",
    dashboardUrl: "https://dashboard.composio.dev",
    defaultUrl: "https://connect.composio.dev/mcp", placeholder: "https://connect.composio.dev/mcp",
    get urlHelp() { return T("features.connections.remoteMcp.providers.pasteTheMcpUrl"); },
    get authHelp() { return T("features.connections.remoteMcp.providers.sessionUrlsAndHeaders"); },
  },
  executor: {
    id: "executor", name: "Executor", supportsBrowserAuth: true,
    get description() { return T("features.connections.remoteMcp.providers.runToolsThroughYour"); },
    instructions: ["Connect your apps and configure action policies in Executor.", "Open Integrations and copy the URL under “Connect an agent”.", "Paste it here and sign in when prompted."],
    setupUrl: "https://executor.sh/docs/mcp-proxy",
    dashboardUrl: "https://executor.sh",
    defaultUrl: "", get placeholder() { return T("features.connections.remoteMcp.providers.pasteYourExecutorWorkspace"); },
    get urlHelp() { return T("features.connections.remoteMcp.providers.useTheHostedWorkspace", { product: "Paperclip" }); },
    get authHelp() { return T("features.connections.remoteMcp.providers.keepAnyOptionsIn"); },
  },
};
