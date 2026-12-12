import { setSecondaryRunQuotaGate } from "./secondary-run-admission.js";
import { withActivationLock } from "./secondary-run-activation-lock.js";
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
 * and installed. Either way the installed gate is wrapped by the MON-1601
 * activation lock, so no secondary run is admitted before the cession
 * coordinator (MON-1579) and the wrapper relay (MON-1580) are both proven
 * active on this instance.
 */
export interface SecondaryRunQuotaGateBootstrap {
  stop(): void;
}

export function bootstrapSecondaryRunQuotaGate(env: NodeJS.ProcessEnv = process.env): SecondaryRunQuotaGateBootstrap {
  const store = createProviderQuotaSnapshotStore();
  const polling: ProviderQuotaPollingHandle | null = startProviderQuotaPolling(store, env);
  const baseGate = polling ? createProviderQuotaGate(store) : undefined;
  if (baseGate) setSecondaryRunQuotaGate(withActivationLock(baseGate));
  // Absent exporter: leave the installed default (`quotaUnknownGate`, which
  // already refuses every secondary run) untouched — nothing to wrap.
  return { stop: () => polling?.stop() };
}
