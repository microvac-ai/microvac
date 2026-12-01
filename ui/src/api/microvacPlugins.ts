import type { MicrovacPluginSettings, UpdateMicrovacPluginConfig } from "@paperclipai/shared";
import { api } from "./client";

/** Settings of the Cordis plugins in `microvac.yml` (instance admins only). */
export const microvacPluginsApi = {
  list: () => api.get<MicrovacPluginSettings[]>("/microvac/plugins"),
  updateConfig: (id: string, body: UpdateMicrovacPluginConfig) =>
    api.put<MicrovacPluginSettings>(`/microvac/plugins/${encodeURIComponent(id)}/config`, body),
};
