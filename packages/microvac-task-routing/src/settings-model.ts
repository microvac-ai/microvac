/** Shapes and pure helpers of the task routing settings panel. */

export interface AllowlistEntry {
  model: string;
  effort: string | null;
  whenToUse?: string;
}

export interface TaskRoutingSettings {
  enabled: boolean;
  minProbability: number;
  minMargin: number;
  hesitation: "decision-card" | "fallback-agent";
  fallbackAgentId: string | null;
  allowlist: AllowlistEntry[];
  projectRouting: boolean;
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
        ...(entry.whenToUse?.trim() ? { whenToUse: entry.whenToUse.trim() } : {}),
      }))
      .filter((entry) => entry.model),
  };
}

