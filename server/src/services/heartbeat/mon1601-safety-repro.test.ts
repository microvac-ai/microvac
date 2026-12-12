import { expect, it } from "vitest";
import { createProviderQuotaGate, createProviderQuotaSnapshotStore, parsePrometheusProviderQuota } from "./provider-quota-prometheus.js";

it("refuses a snapshot with an unreadable quota window", () => {
  const text = 'microvac_provider_quota_used_percent{provider="codex",account="default",window="5h"} 10\nmicrovac_provider_quota_used_percent{provider="codex",account="default",window="7d"} NaN';
  const windows = parsePrometheusProviderQuota(text).get(JSON.stringify(["codex", "default"])) ?? [];
  const now = new Date();
  const store = createProviderQuotaSnapshotStore();
  store.set({ provider: "codex", account: "default" }, { fetchedAt: now, windows });
  expect(createProviderQuotaGate(store)({ id: "a", companyId: "c", adapterType: "codex_local", adapterConfig: {} }, now).admissible).toBe(false);
});
