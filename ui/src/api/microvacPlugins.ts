import type {
  InstallMicrovacPlugin,
  MicrovacBuiltInPlugin,
  MicrovacPluginInstallPolicy,
  MicrovacPluginInstallPreview,
  MicrovacPluginInstallSpec,
  MicrovacPluginSettings,
  UpdateMicrovacPluginConfig,
} from "@paperclipai/shared";
import { api } from "./client";

/** Settings of the Cordis plugins in `microvac.yml` (instance admins only). */
export const microvacPluginsApi = {
  list: () => api.get<MicrovacPluginSettings[]>("/microvac/plugins"),
  listBuiltIns: () => api.get<MicrovacBuiltInPlugin[]>("/microvac/plugins/builtins"),
  updateConfig: (id: string, body: UpdateMicrovacPluginConfig) =>
    api.put<MicrovacPluginSettings>(`/microvac/plugins/${encodeURIComponent(id)}/config`, body),
  installPolicy: () => api.get<MicrovacPluginInstallPolicy>("/microvac/plugins/install/policy"),
  previewInstall: (body: MicrovacPluginInstallSpec) =>
    api.post<MicrovacPluginInstallPreview>("/microvac/plugins/install/preview", body),
  install: (body: InstallMicrovacPlugin) => api.post<MicrovacPluginSettings>("/microvac/plugins/install", body),
};
