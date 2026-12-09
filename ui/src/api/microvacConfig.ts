import type {
  MicrovacAuthenticationStatus,
  MicrovacAuthenticationUpdate,
  MicrovacAuthenticationUpdateResult,
  MicrovacConfigChange,
  MicrovacConfigConfirmation,
  MicrovacConfigGrant,
  MicrovacConfigDescription,
  MicrovacConfigReadResult,
  MicrovacConfigWriteResult,
  MicrovacDaneelStatus,
  MicrovacStartupStatus,
} from "@paperclipai/shared";
import { api } from "./client";

/**
 * The config tools (ADR 0013): catalog, values, writes, undo and the journal;
 * the guardrails (ADR 0014): confirmations and Configure Microvac grants;
 * Daneel's setup per company.
 */
export const microvacConfigApi = {
  describe: (q?: string) =>
    api.get<MicrovacConfigDescription>(`/microvac/config/describe${q ? `?${new URLSearchParams({ q })}` : ""}`),
  read: (keys: string[]) => api.post<MicrovacConfigReadResult>("/microvac/config/read", { keys }),
  set: (key: string, value: unknown) => api.post<MicrovacConfigWriteResult>("/microvac/config/set", { key, value }),
  undo: (change: number) => api.post<MicrovacConfigWriteResult>("/microvac/config/undo", { change }),
  journal: (options: { limit?: number; before?: number } = {}) => {
    const params = new URLSearchParams();
    if (options.limit) params.set("limit", String(options.limit));
    if (options.before) params.set("before", String(options.before));
    const query = params.toString();
    return api.get<MicrovacConfigChange[]>(`/microvac/config/journal${query ? `?${query}` : ""}`);
  },
  startup: () => api.get<MicrovacStartupStatus>("/microvac/config/startup"),
  decideStartup: (decision: "keep" | "restore") =>
    api.post<MicrovacStartupStatus>("/microvac/config/startup/decision", { decision }),
  authentication: () => api.get<MicrovacAuthenticationStatus>("/microvac/config/authentication"),
  updateAuthentication: (update: MicrovacAuthenticationUpdate) =>
    api.post<MicrovacAuthenticationUpdateResult>("/microvac/config/authentication", update),
  confirmations: (status?: MicrovacConfigConfirmation["status"]) =>
    api.get<MicrovacConfigConfirmation[]>(`/microvac/config/confirmations${status ? `?status=${status}` : ""}`),
  grants: () => api.get<MicrovacConfigGrant[]>("/microvac/config/grants"),
  setGrant: (agentId: string, granted: boolean) =>
    api.put<{ agentId: string; granted: boolean; changed: boolean }>(`/microvac/config/grants/${encodeURIComponent(agentId)}`, {
      granted,
    }),
  daneel: (companyId: string) => api.get<MicrovacDaneelStatus>(`/microvac/daneel/companies/${encodeURIComponent(companyId)}`),
  provisionDaneel: (companyId: string, adapterType?: string) =>
    api.post<MicrovacDaneelStatus>(
      `/microvac/daneel/companies/${encodeURIComponent(companyId)}/provision`,
      adapterType ? { adapterType } : {},
    ),
};
