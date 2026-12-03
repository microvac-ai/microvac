import type { MicrovacUpdateSettingsPatch, MicrovacUpdateStatus } from "@paperclipai/shared";
import { api } from "@/api/client";

/** Core updates of the instance (ADR 0012), instance admins only. */
export const microvacUpdatesApi = {
  status: () => api.get<MicrovacUpdateStatus>("/microvac/updates"),
  check: () => api.post<MicrovacUpdateStatus>("/microvac/updates/check", {}),
  apply: () => api.post<MicrovacUpdateStatus>("/microvac/updates/apply", {}),
  force: () => api.post<MicrovacUpdateStatus>("/microvac/updates/force", {}),
  cancel: () => api.post<MicrovacUpdateStatus>("/microvac/updates/cancel", {}),
  rollback: () => api.post<MicrovacUpdateStatus>("/microvac/updates/rollback", { acknowledgeDataLoss: true }),
  restore: (version: string) =>
    api.post<MicrovacUpdateStatus>("/microvac/updates/restore", { version, acknowledgeDataLoss: true }),
  updateSettings: (patch: MicrovacUpdateSettingsPatch) =>
    api.patch<MicrovacUpdateStatus>("/microvac/updates/settings", patch),
};
