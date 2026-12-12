/** Shapes and pure helpers of the task routing settings panel. */

export interface AllowlistEntry {
  model: string;
  effort: string | null;
  /** The provider the model runs on (`anthropic`, `openai-codex`…): its quota is checked. */
  provider?: string;
  whenToUse?: string;
  /** The only agents the entry may be chosen for; absent or empty: every agent. */
  agentIds?: string[];
}

export interface TaskRoutingSettings {
  enabled: boolean;
  minProbability: number;
  minMargin: number;
  hesitation: "decision-card" | "fallback-agent";
  fallbackAgentId: string | null;
  allowlist: AllowlistEntry[];
  projectRouting: boolean;
  /** Reserved projects (ADR 0021): one switch for the whole feature. */
  reservedProjects: boolean;
  /** ADR 0025: the project first, then the agent among its candidates; or both in one call. */
  decisionOrder?: "project-first" | "together";
  /** MON-1368: agents whose own model routing never changes. */
  pinnedModelAgentIds?: string[];
  /** MON-1368: used percent of a provider's quota from which routing avoids its models. */
  quotaLimit?: number;
  /** MON-1664: also choose the run settings of tasks created already assigned to an agent. */
  routeModelForAssigned?: boolean;
}

/** `GET/PUT …/agents/:agentId/reserved-projects`. */
export interface ReservedProjectsResponse {
  projectIds: string[];
  enabled: boolean;
  canManage: boolean;
}

export function reservedProjectsPath(companyId: string, agentId: string) {
  return `${settingsPath(companyId)}/agents/${agentId}/reserved-projects`;
}

/** Toggles an agent in an allowlist entry's `agentIds`; an empty list means every agent. */
export function toggleEntryAgent(entry: AllowlistEntry, agentId: string): AllowlistEntry {
  const current = entry.agentIds ?? [];
  const agentIds = current.includes(agentId) ? current.filter((id) => id !== agentId) : [...current, agentId];
  const { agentIds: _previous, ...rest } = entry;
  return agentIds.length > 0 ? { ...rest, agentIds } : rest;
}

/** Toggles a project in a reservation list, keeping the list's order. */
export function toggleProject(projectIds: string[], projectId: string): string[] {
  return projectIds.includes(projectId) ? projectIds.filter((id) => id !== projectId) : [...projectIds, projectId];
}

export function settingsPath(companyId: string) {
  return `/companies/${companyId}/microvac/task-routing`;
}

/** Cleans a draft before saving: blank allowlist rows dropped, efforts and notes trimmed. */
export function cleanSettings(draft: TaskRoutingSettings): TaskRoutingSettings {
  return {
    ...draft,
    fallbackAgentId: draft.hesitation === "fallback-agent" ? draft.fallbackAgentId : null,
    allowlist: draft.allowlist
      .map((entry) => ({
        model: entry.model.trim(),
        effort: entry.effort?.trim() ? entry.effort.trim() : null,
        ...(entry.provider?.trim() ? { provider: entry.provider.trim() } : {}),
        ...(entry.whenToUse?.trim() ? { whenToUse: entry.whenToUse.trim() } : {}),
        ...(entry.agentIds && entry.agentIds.length > 0 ? { agentIds: [...new Set(entry.agentIds)] } : {}),
      }))
      .filter((entry) => entry.model),
  };
}

