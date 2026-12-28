import type {
  ChangeMicrovacPluginVersion,
  EnableMicrovacBundledPlugin,
  InstallMicrovacPlugin,
  MicrovacAvailableBundledPlugin,
  MicrovacBuiltInPlugin,
  MicrovacCompanyPlugin,
  MicrovacMarketplaceSearch,
  MicrovacMarketplaceSource,
  MicrovacPluginUpdates,
  MicrovacPluginInstallPolicy,
  MicrovacPluginInstallPreview,
  MicrovacPluginInstallSpec,
  MicrovacPluginSettings,
  RemovedMicrovacPlugin,
  UpdateMicrovacPluginConfig,
} from "@paperclipai/shared";
import { api } from "./client";

/** The plugins one company can switch off for itself (ADR 0044). */
export const companyPluginsApi = {
  list: (companyId: string) =>
    api.get<MicrovacCompanyPlugin[]>(`/companies/${encodeURIComponent(companyId)}/microvac-plugins`),
  setEnabled: (companyId: string, pluginId: string, enabled: boolean) =>
    api.put<MicrovacCompanyPlugin[]>(
      `/companies/${encodeURIComponent(companyId)}/microvac-plugins/${encodeURIComponent(pluginId)}`,
      { enabled },
    ),
  deleteData: (companyId: string, pluginId: string) =>
    api.delete<MicrovacCompanyPlugin[]>(
      `/companies/${encodeURIComponent(companyId)}/microvac-plugins/${encodeURIComponent(pluginId)}/data`,
    ),
};

/** Settings of the Cordis plugins in `microvac.yml` (instance admins only). */
export const microvacPluginsApi = {
  list: () => api.get<MicrovacPluginSettings[]>("/microvac/plugins"),
  listBuiltIns: () => api.get<MicrovacBuiltInPlugin[]>("/microvac/plugins/builtins"),
  listAvailableBundled: () => api.get<MicrovacAvailableBundledPlugin[]>("/microvac/plugins/bundled-available"),
  enableBundled: (body: EnableMicrovacBundledPlugin) =>
    api.post<MicrovacPluginSettings>("/microvac/plugins/bundled/enable", body),
  updateConfig: (id: string, body: UpdateMicrovacPluginConfig) =>
    api.put<MicrovacPluginSettings>(`/microvac/plugins/${encodeURIComponent(id)}/config`, body),
  installPolicy: () => api.get<MicrovacPluginInstallPolicy>("/microvac/plugins/install/policy"),
  previewInstall: (body: MicrovacPluginInstallSpec) =>
    api.post<MicrovacPluginInstallPreview>("/microvac/plugins/install/preview", body),
  install: (body: InstallMicrovacPlugin) => api.post<MicrovacPluginSettings>("/microvac/plugins/install", body),
  setDisabled: (id: string, disabled: boolean) =>
    api.put<MicrovacPluginSettings>(`/microvac/plugins/${encodeURIComponent(id)}/disabled`, { disabled }),
  remove: (id: string) => api.delete<RemovedMicrovacPlugin>(`/microvac/plugins/${encodeURIComponent(id)}`),
  changeVersion: (id: string, body: ChangeMicrovacPluginVersion) =>
    api.put<MicrovacPluginSettings>(`/microvac/plugins/${encodeURIComponent(id)}/version`, body),
  searchMarketplace: (q: string, includeIncompatible = false) =>
    api.get<MicrovacMarketplaceSearch>(
      `/microvac/marketplace?${new URLSearchParams({ q, incompatible: String(includeIncompatible) })}`,
    ),
  marketplaceSources: () => api.get<MicrovacMarketplaceSource[]>("/microvac/marketplace/sources"),
  saveMarketplaceSources: (sources: MicrovacMarketplaceSource[]) =>
    api.put<MicrovacMarketplaceSource[]>("/microvac/marketplace/sources", { sources }),
  updates: () => api.get<MicrovacPluginUpdates>("/microvac/marketplace/updates"),
};
