import type { MicrovacPushStatus, MicrovacPushSubscription } from "@paperclipai/shared";
import { api } from "@/api/client";

export const microvacPushApi = {
  status: (endpoint: string | null) =>
    api.get<MicrovacPushStatus>(`/microvac/push${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ""}`),
  subscribe: (subscription: MicrovacPushSubscription) =>
    api.post<{ subscribed: true }>("/microvac/push/subscriptions", subscription),
  unsubscribe: (endpoint: string) => api.delete<void>("/microvac/push/subscriptions", { endpoint }),
  test: (endpoint: string) => api.post<{ outcome: "delivered" | "gone" | "failed" }>("/microvac/push/test", { endpoint }),
};
