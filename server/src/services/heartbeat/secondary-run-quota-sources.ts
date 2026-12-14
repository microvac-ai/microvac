import {
  quotaUnknownGate,
  setSecondaryRunQuotaGate,
  type SecondaryRunQuotaGate,
  type SecondaryRunQuotaVerdict,
} from "./secondary-run-admission.js";
import { withActivationLock } from "./secondary-run-activation-lock.js";

/**
 * The single place that installs the secondary-run quota gate (MON-1724).
 *
 * Two quota sources exist: the Prometheus exporter (MON-1601) and the AI
 * account quota collector (MON-1659). Each registers its own gate here; this
 * module composes them and always installs the result behind the activation
 * lock, so no source can bypass MON-1601's "no secondary run before the
 * cession coordinator and the wrapper relay are proven active". Sources must
 * never call `setSecondaryRunQuotaGate` themselves.
 */
export type SecondaryRunQuotaSource = "prometheus" | "collector";

const sources = new Map<SecondaryRunQuotaSource, SecondaryRunQuotaGate>();

/**
 * A source that knows nothing about the agent (`quota_unknown`) does not
 * veto; any other refusal from a source holding a reading (stale, at or over
 * threshold) does. No source admitting leaves the agent unknown (fail-closed).
 */
export function composeQuotaSources(gates: SecondaryRunQuotaGate[]): SecondaryRunQuotaGate {
  return (agent, now): SecondaryRunQuotaVerdict => {
    let admitted = false;
    for (const gate of gates) {
      const verdict = gate(agent, now);
      if (verdict.admissible) admitted = true;
      else if (verdict.reason !== "quota_unknown") return verdict;
    }
    return admitted ? { admissible: true } : { admissible: false, reason: "quota_unknown" };
  };
}

/** Registers (or removes, with null) one quota source and reinstalls the composed gate behind the activation lock. */
export function setSecondaryRunQuotaSource(name: SecondaryRunQuotaSource, gate: SecondaryRunQuotaGate | null): void {
  if (gate) sources.set(name, gate);
  else sources.delete(name);
  // No source: the default `quotaUnknownGate` already refuses every secondary run.
  setSecondaryRunQuotaGate(sources.size > 0 ? withActivationLock(composeQuotaSources([...sources.values()])) : quotaUnknownGate);
}

/** Test-only: forgets every source and restores the default gate. */
export function resetSecondaryRunQuotaSourcesForTests(): void {
  sources.clear();
  setSecondaryRunQuotaGate(null);
}
