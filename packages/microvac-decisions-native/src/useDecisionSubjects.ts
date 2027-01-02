import { ApiError, api, useQuery } from "@microvac/ui";
import { decisionTaskId, type DecisionSubjects, type NativeDecision } from "./model.js";

const REFRESH_MS = 60_000;
/** The most tasks one request may ask for. */
const PAGE = 100;

/** The subjects of one company; `null` when the plugin that owns them is off there. */
async function companySubjects(companyId: string, taskIds: string[]): Promise<DecisionSubjects | null> {
  const found: DecisionSubjects = {};
  try {
    for (let at = 0; at < taskIds.length; at += PAGE) {
      const ids = taskIds.slice(at, at + PAGE).join(",");
      Object.assign(found, (await api.get<{ subjects: DecisionSubjects }>(`/companies/${encodeURIComponent(companyId)}/home-overview/task-subjects?taskIds=${ids}`)).subjects);
    }
    return found;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export interface DecisionSubjectsState {
  /** The subject of each task; `null` when no company has subjects. */
  subjects: DecisionSubjects | null;
  isLoading: boolean;
  error: unknown;
}

/** The subjects of the tasks that the decisions are about (ADR 0047, ADR 0048). */
export function useDecisionSubjects(decisions: readonly NativeDecision[], companyId: string): DecisionSubjectsState {
  const byCompany = new Map<string, Set<string>>();
  for (const { item } of decisions) {
    const taskId = decisionTaskId(item);
    const owner = item.companyId ?? companyId;
    if (!taskId || !owner) continue;
    byCompany.set(owner, (byCompany.get(owner) ?? new Set()).add(taskId));
  }
  const wanted = [...byCompany].map(([id, taskIds]) => [id, [...taskIds].sort()] as const).sort(([a], [b]) => a.localeCompare(b));
  const query = useQuery<DecisionSubjects | null>({
    queryKey: ["microvac", "subjects", "decisions", wanted],
    queryFn: async () => {
      const found = (await Promise.all(wanted.map(([id, taskIds]) => companySubjects(id, taskIds)))).filter((subjects) => subjects !== null);
      return found.length > 0 ? Object.assign({}, ...found) : null;
    },
    enabled: wanted.length > 0,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    placeholderData: (previous) => previous,
    retry: false,
  });
  return { subjects: query.data ?? null, isLoading: wanted.length > 0 && query.isPending, error: query.error };
}
