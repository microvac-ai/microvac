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
 * - the wrapper relay (MON-1580, company-os deposit, shipped and `done`):
 *   `tools/paperclip-run-slot.py` holds one of `PAPERCLIP_RUN_SLOTS` global
 *   slots for the whole run and relays a secondary run's yield request into
 *   the session. The ticket's own spec defines this prerequisite's proof as
 *   `PAPERCLIP_RUN_SLOTS == MICROVAC_MAX_CONCURRENT_RUNS`: both configured,
 *   both positive integers, and equal — i.e. Microvac's own concurrency cap
 *   matches the slot count the wrapper enforces for this instance, so the
 *   wrapper is wired for the deployment actually running. Security review
 *   (MON-1639, approved) assessed exactly this mechanism and raised no
 *   objection to it; this module does not invent a stronger check the spec
 *   and that review never required.
 *
 * Fail-closed throughout: anything inconclusive counts as not proven, and
 * `withActivationLock` refuses admission rather than falling through to the
 * quota gate.
 */

export const ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS = 5 * 60_000;
/** Ceiling scheduling.ts applies to the coordinator's next wake, so the tick recorded below never goes stale merely for lack of a due secondary run. */
export const ACTIVATION_LOCK_LIVENESS_TICK_MS = 2 * 60_000;

let lastCessionCoordinatorTickAt: number | null = null;
let lastActivationDemandAt: number | null = null;
let cessionCoordinatorWake: (() => void) | null = null;

/** Called every time the cession coordinator's tick actually runs (scheduling.ts). */
export function recordCessionCoordinatorTick(now: Date = new Date()): void {
  lastCessionCoordinatorTickAt = now.getTime();
}

/** Installs the in-process wake of the cession coordinator's deadline queue (index.ts). */
export function setCessionCoordinatorWake(wake: (() => void) | null): void {
  cessionCoordinatorWake = wake;
}

/**
 * MON-1719: the liveness ceiling only matters while secondary admission is
 * actually being asked for. An instance where no secondary run is ever
 * evaluated must stay quiet (no periodic database wake), so the coordinator
 * keeps its ceiling only within one proof window of the last admission
 * request. The first request after a quiet period is refused fail-closed
 * (`cession_coordinator_unproven`) and wakes the coordinator, whose tick then
 * proves it alive for the next request.
 */
export function cessionCoordinatorLivenessDemanded(
  now: Date = new Date(),
  maxAgeMs: number = ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS,
): boolean {
  if (lastActivationDemandAt === null) return false;
  const age = now.getTime() - lastActivationDemandAt;
  return Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
}

/** Test-only: forgets any previously recorded tick, demand and wake. */
export function resetCessionCoordinatorTickForTests(): void {
  lastCessionCoordinatorTickAt = null;
  lastActivationDemandAt = null;
  cessionCoordinatorWake = null;
}

export function cessionCoordinatorProvenActive(
  now: Date = new Date(),
  maxAgeMs: number = ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS,
): boolean {
  if (lastCessionCoordinatorTickAt === null) return false;
  const age = now.getTime() - lastCessionCoordinatorTickAt;
  return Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 && String(value) === raw.trim() ? value : null;
}

export function wrapperRelayProvenActive(env: NodeJS.ProcessEnv = process.env): boolean {
  const slots = parsePositiveInt(env.PAPERCLIP_RUN_SLOTS);
  const maxConcurrentRuns = parsePositiveInt(env.MICROVAC_MAX_CONCURRENT_RUNS);
  if (slots === null || maxConcurrentRuns === null) return false;
  return slots === maxConcurrentRuns;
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
    lastActivationDemandAt = now.getTime();
    const verdict = activationLockVerdict(now);
    if (verdict.locked) {
      if (verdict.reason === "cession_coordinator_unproven") cessionCoordinatorWake?.();
      return { admissible: false, reason: "quota_activation_locked" };
    }
    return gate(agent, now);
  };
}
