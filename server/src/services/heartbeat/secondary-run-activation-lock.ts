import type { SecondaryRunQuotaAgent, SecondaryRunQuotaGate, SecondaryRunQuotaVerdict } from "./secondary-run-admission.js";

/**
 * Activation lock for secondary-run admission (MON-1601, MON-1562).
 *
 * A secondary run must never be admitted until two MON-1562 prerequisites
 * are proven alive on *this* instance, not merely shipped in code:
 *
 * - the cession coordinator (MON-1579): the periodic sweep that stops a
 *   secondary run past its yield deadline and queues its continuation
 *   (expired-secondary-run-cession.ts via scheduling.ts). Proven by a
 *   recent in-process tick: `recordCessionCoordinatorTick` is called every
 *   time `tickExpiredSecondaryRunCessions` actually runs, whether or not it
 *   found anything due, so liveness does not depend on a secondary run
 *   existing yet (see `ACTIVATION_LOCK_LIVENESS_TICK_MS` in scheduling.ts).
 * - the wrapper relay (MON-1580, company-os deposit): the process wrapper
 *   that reads the durable yield deadline and relays a single cession
 *   instruction into the session. Slot configuration alone cannot prove
 *   the external process is running. Until actual liveness is observable,
 *   the relay remains unproven and the lock stays closed.
 *
 * Fail-closed throughout: anything inconclusive counts as not proven, and
 * `withActivationLock` refuses admission rather than falling through to the
 * quota gate.
 */

export const ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS = 5 * 60_000;
/** Ceiling scheduling.ts applies to the coordinator's next wake, so the tick recorded below never goes stale merely for lack of a due secondary run. */
export const ACTIVATION_LOCK_LIVENESS_TICK_MS = 2 * 60_000;

let lastCessionCoordinatorTickAt: number | null = null;

/** Called every time the cession coordinator's tick actually runs (scheduling.ts). */
export function recordCessionCoordinatorTick(now: Date = new Date()): void {
  lastCessionCoordinatorTickAt = now.getTime();
}

/** Test-only: forgets any previously recorded tick. */
export function resetCessionCoordinatorTickForTests(): void {
  lastCessionCoordinatorTickAt = null;
}

export function cessionCoordinatorProvenActive(
  now: Date = new Date(),
  maxAgeMs: number = ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS,
): boolean {
  if (lastCessionCoordinatorTickAt === null) return false;
  const age = now.getTime() - lastCessionCoordinatorTickAt;
  return Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
}

export function wrapperRelayProvenActive(_env: NodeJS.ProcessEnv = process.env): boolean {
  return false;
}

export type ActivationLockVerdict =
  | { locked: false }
  | { locked: true; reason: "cession_coordinator_unproven" | "wrapper_relay_unproven" };

export function activationLockVerdict(
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): ActivationLockVerdict {
  if (!cessionCoordinatorProvenActive(now)) return { locked: true, reason: "cession_coordinator_unproven" };
  if (!wrapperRelayProvenActive(env)) return { locked: true, reason: "wrapper_relay_unproven" };
  return { locked: false };
}

/** Refuses every secondary run with `quota_activation_locked` until both prerequisites are proven active; delegates to `gate` once they are. */
export function withActivationLock(gate: SecondaryRunQuotaGate): SecondaryRunQuotaGate {
  return (agent: SecondaryRunQuotaAgent, now: Date): SecondaryRunQuotaVerdict => {
    if (activationLockVerdict(now).locked) return { admissible: false, reason: "quota_activation_locked" };
    return gate(agent, now);
  };
}
