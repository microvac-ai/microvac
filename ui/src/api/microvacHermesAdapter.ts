import type { MicrovacHermesAdapterSettings, UpdateMicrovacHermesAdapterEnabled } from "@paperclipai/shared";
import { api } from "./client";

/** Settings of the Hermes adapter plugin (ADR 0008 / ADR 0011), instance admins only. */
export const microvacHermesAdapterApi = {
  get: () => api.get<MicrovacHermesAdapterSettings>("/microvac/plugins/hermes-adapter"),
  setEnabled: (body: UpdateMicrovacHermesAdapterEnabled) =>
    api.put<MicrovacHermesAdapterSettings>("/microvac/plugins/hermes-adapter/enabled", body),
};
