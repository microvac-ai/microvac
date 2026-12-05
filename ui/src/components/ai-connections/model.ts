import { t as T } from "@/i18n";
/** Redacted presentation contracts shared with the production API. */
import { isAiConnectionCompatible, type AiConnectionMetadata, type AiProvider, type AiAuthMethod, type AiManagedConnectionSummary, type AiConnectionBinding } from "@paperclipai/shared";
export type { AiProvider, AiAuthMethod, AiConnectionBinding } from "@paperclipai/shared";
export type AiConnectionStatus = AiManagedConnectionSummary["status"];

export const AI_PROVIDERS: Record<
  AiProvider,
  { name: string; subscriptionName?: string; logo?: string }
> = {
  github: { name: "GitHub Copilot", logo: "/brands/apps/github-copilot.svg" },
  google: { name: "Antigravity", get subscriptionName() { return T("components.aiConnections.model.antigravityAccount"); }, logo: "/brands/apps/antigravity.svg" },
  anthropic: {
    name: "Claude",
    get subscriptionName() { return T("components.aiConnections.model.claudeSubscription"); },
    logo: "/brands/claude-color.svg",
  },
  openai: {
    name: "OpenAI",
    get subscriptionName() { return T("components.aiConnections.model.chatgptSubscription"); },
    logo: "/brands/codex-color.svg",
  },
  openrouter: { name: "OpenRouter", logo: "/brands/apps/openrouter.svg" },
  xai: {
    name: "Grok",
    get subscriptionName() { return T("components.aiConnections.model.grokSubscription"); },
    logo: "/brands/adapters/grok.svg",
  },
};

export type AiConnectionSummary = Omit<AiManagedConnectionSummary, "isDefault"> & { isDefault?: boolean };

/** Before model selection, test harness support without excluding multi-provider accounts. */
export function isAiConnectionCompatibleForSelection(
  connection: AiConnectionMetadata | AiConnectionBinding,
  adapterType: string,
  model?: string,
) {
  return isAiConnectionCompatible(connection, adapterType, model || `${connection.provider}/`);
}

export interface AiConnectionRequirement {
  companyId: string;
  provider: AiProvider;
  method?: AiAuthMethod;
}

export const AI_CONNECTION_STATUS: Record<AiConnectionStatus, string> = {
  get connected() { return T("components.aiConnections.model.connected"); },
  get needs_attention() { return T("components.aiConnections.model.needsAttention"); },
  get expired() { return T("components.aiConnections.model.expired"); },
  get revoked() { return T("components.aiConnections.model.revoked"); },
};

export function defaultAiConnectionName(ownerName: string | undefined, provider: AiProvider, method: AiAuthMethod) {
  const owner = ownerName?.trim();
  const prefix = owner && owner !== "You" ? `${owner}'s` : "My";
  const providerName = method === "subscription"
    ? AI_PROVIDERS[provider].subscriptionName ?? AI_PROVIDERS[provider].name
    : `${AI_PROVIDERS[provider].name} API`;
  return `${prefix} ${providerName} account`;
}

export function aiMethodLabel(provider: AiProvider, method: AiAuthMethod) {
  return method === "subscription"
    ? (AI_PROVIDERS[provider].subscriptionName ?? T("components.aiConnections.model.subscriptionUnavailable"))
    : provider === "github" ? T("components.aiConnections.model.personalAccessToken") : T("components.aiConnections.model.apiKey");
}

export function aiConnectionDisplayLabel(connection: AiConnectionSummary) {
  const personal = connection.ownership === "personal";
  return [
    connection.name,
    aiMethodLabel(connection.provider, connection.method),
    personal ? "Personal" : T("components.aiConnections.model.companyShared"),
    connection.accountLabel || connection.ownerName,
  ].filter(Boolean).join(" · ");
}

export function matchesAiRequirement(
  connection: AiConnectionSummary,
  requirement: AiConnectionRequirement,
) {
  return (
    connection.companyId === requirement.companyId &&
    connection.provider === requirement.provider &&
    (requirement.method === undefined || connection.method === requirement.method)
  );
}

export function personalAiDefault(
  connections: AiConnectionSummary[],
  requirement: AiConnectionRequirement,
  userId: string,
) {
  // Never choose another account because the declared default is unhealthy.
  return connections.find(
    (connection) =>
      matchesAiRequirement(connection, { ...requirement, method: undefined }) &&
      connection.ownership === "personal" &&
      connection.ownerUserId === userId &&
      connection.isDefault,
  );
}

export function aiConnectionProblem(connection?: AiConnectionSummary) {
  if (!connection)
    return T("components.aiConnections.model.noConnectionSelectedConnect");
  return (
    connection.unavailableReason ??
    (connection.status === "connected"
      ? null
      : T("components.aiConnections.model.valueReconnectThisAccount", { value: AI_CONNECTION_STATUS[connection.status] }))
  );
}

export function bindingProblem(
  binding: AiConnectionBinding,
  requirement: AiConnectionRequirement,
  connections: AiConnectionSummary[],
  userId: string,
  _agentId: string,
) {
  if (
    binding.provider !== requirement.provider ||
    (binding.mode !== "responsible_user" && requirement.method !== undefined && binding.method !== requirement.method)
  )
    return T("components.aiConnections.model.chooseAConnectionCompatible");
  if (binding.mode === "responsible_user")
    return aiConnectionProblem(
      personalAiDefault(connections, requirement, userId),
    );
  const connection = connections.find(
    (item) =>
      item.id === binding.connectionId &&
      item.grantId === binding.grantId &&
      item.method === binding.method &&
      matchesAiRequirement(item, requirement),
  );
  if (!connection)
    return T("components.aiConnections.model.thisConnectionIsNo");
  if (binding.mode === "shared" && connection.ownership !== "shared")
    return T("components.aiConnections.model.chooseACompanyShared");
  if (
    binding.mode === "delegated" &&
    (connection.ownership !== "personal" ||
      connection.ownerUserId !== userId)
  )
    return T("components.aiConnections.model.thisCredentialIsNot");
  return aiConnectionProblem(connection);
}
