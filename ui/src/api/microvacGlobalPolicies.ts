import type {
  MicrovacGlobalPolicies,
  MicrovacGlobalPolicyChange,
  MicrovacGlobalPolicySwitchRequest,
  MicrovacGlobalPolicySwitchResult,
} from "@paperclipai/shared";
import { api } from "./client";

/** Instance admin API for the Microvac global policies (docs/microvac/global-policies.md). */
export const microvacGlobalPoliciesApi = {
  list: () => api.get<MicrovacGlobalPolicies>("/microvac/global-policies"),
  changes: (options: { limit?: number; before?: number } = {}) => {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.before !== undefined) params.set("before", String(options.before));
    const query = params.toString();
    return api.get<{ changes: MicrovacGlobalPolicyChange[] }>(
      `/microvac/global-policies/changes${query ? `?${query}` : ""}`,
    );
  },
  switch: (id: string, body: MicrovacGlobalPolicySwitchRequest) =>
    api.patch<MicrovacGlobalPolicySwitchResult>(`/microvac/global-policies/${encodeURIComponent(id)}`, body),
};
