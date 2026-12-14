import { setSecondaryRunQuotaSource } from "./secondary-run-quota-sources.js";
import {
  createProviderQuotaGate,
  createProviderQuotaSnapshotStore,
  startProviderQuotaPolling,
  type ProviderQuotaPollingHandle,
} from "./provider-quota-prometheus.js";

/**
 * Server startup wiring for the secondary-run quota gate (MON-1601).
 *
 * `MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL` unset: the default
 * `quotaUnknownGate` stays installed (fail-closed, MON-1574's default).
 * Set: a Prometheus-backed snapshot cache is polled outside any transaction
 * and registered as the "prometheus" quota source, which
 * `secondary-run-quota-sources.ts` installs behind the activation lock
 * together with the quota collector's source. No secondary run is admitted
 * before the cession coordinator (MON-1579) and the wrapper relay (MON-1580)
 * are both proven active on this instance.
 */
export interface SecondaryRunQuotaGateBootstrap {
  stop(): void;
}

export function bootstrapSecondaryRunQuotaGate(env: NodeJS.ProcessEnv = process.env): SecondaryRunQuotaGateBootstrap {
  const store = createProviderQuotaSnapshotStore();
  const polling: ProviderQuotaPollingHandle | null = startProviderQuotaPolling(store, env);
  const baseGate = polling ? createProviderQuotaGate(store) : undefined;
  // Absent exporter: no source to register; the collector's source, if any, still applies.
  if (baseGate) setSecondaryRunQuotaSource("prometheus", baseGate);
  return { stop: () => polling?.stop() };
}
