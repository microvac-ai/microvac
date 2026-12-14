import { afterEach, describe, expect, it } from "vitest";
import type { SecondaryRunQuotaAgent, SecondaryRunQuotaGate } from "./secondary-run-admission.js";
import {
  ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS,
  activationLockVerdict,
  cessionCoordinatorLivenessDemanded,
  cessionCoordinatorProvenActive,
  recordCessionCoordinatorTick,
  resetCessionCoordinatorTickForTests,
  setCessionCoordinatorWake,
  withActivationLock,
  wrapperRelayProvenActive,
} from "./secondary-run-activation-lock.js";

// MON-1601: no secondary run is admitted until the cession coordinator
// (MON-1579) and the wrapper relay (MON-1580) are both proven active on
// this instance. Fail-closed on every inconclusive case.

const now = new Date("2026-12-12T10:00:00Z");
const agent: SecondaryRunQuotaAgent = {
  id: "agent-1", companyId: "company-1", adapterType: "hermes_local", adapterConfig: {},
};

afterEach(() => { resetCessionCoordinatorTickForTests(); });

describe("cessionCoordinatorProvenActive", () => {
  it("is not proven before any tick was ever recorded", () => {
    expect(cessionCoordinatorProvenActive(now)).toBe(false);
  });

  it("is proven right after a tick, and stays proven within the max age", () => {
    recordCessionCoordinatorTick(now);
    expect(cessionCoordinatorProvenActive(now)).toBe(true);
    expect(cessionCoordinatorProvenActive(new Date(now.getTime() + ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS))).toBe(true);
  });

  it("goes stale once the tick is older than the max age", () => {
    recordCessionCoordinatorTick(now);
    expect(cessionCoordinatorProvenActive(new Date(now.getTime() + ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS + 1))).toBe(false);
  });

  it("fails closed on a tick recorded in the future relative to now (clock skew)", () => {
    recordCessionCoordinatorTick(new Date(now.getTime() + 60_000));
    expect(cessionCoordinatorProvenActive(now)).toBe(false);
  });
});

describe("wrapperRelayProvenActive", () => {
  it("fails closed when PAPERCLIP_RUN_SLOTS is unset", () => {
    expect(wrapperRelayProvenActive({ MICROVAC_MAX_CONCURRENT_RUNS: "4" })).toBe(false);
  });

  it("fails closed when MICROVAC_MAX_CONCURRENT_RUNS is unset", () => {
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "4" })).toBe(false);
  });

  it("fails closed when the two values mismatch", () => {
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "4", MICROVAC_MAX_CONCURRENT_RUNS: "5" })).toBe(false);
  });

  it("fails closed on a non-numeric or zero value", () => {
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "abc", MICROVAC_MAX_CONCURRENT_RUNS: "abc" })).toBe(false);
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "0", MICROVAC_MAX_CONCURRENT_RUNS: "0" })).toBe(false);
  });

  it("proves relay liveness from equal, positive, well-formed slot values", () => {
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "4", MICROVAC_MAX_CONCURRENT_RUNS: "4" })).toBe(true);
  });

  it("fails closed on a value with leading/trailing noise (not a clean integer)", () => {
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "4x", MICROVAC_MAX_CONCURRENT_RUNS: "4" })).toBe(false);
  });

  it("fails closed on a negative value", () => {
    expect(wrapperRelayProvenActive({ PAPERCLIP_RUN_SLOTS: "-4", MICROVAC_MAX_CONCURRENT_RUNS: "-4" })).toBe(false);
  });
});

describe("activationLockVerdict", () => {
  const activeEnv = { PAPERCLIP_RUN_SLOTS: "4", MICROVAC_MAX_CONCURRENT_RUNS: "4" };

  it("locks on the coordinator first when neither prerequisite is proven", () => {
    expect(activationLockVerdict(now, activeEnv)).toEqual({ locked: true, reason: "cession_coordinator_unproven" });
  });

  it("locks on the wrapper relay once the coordinator is proven but the wrapper is not", () => {
    recordCessionCoordinatorTick(now);
    expect(activationLockVerdict(now, {})).toEqual({ locked: true, reason: "wrapper_relay_unproven" });
  });

  it("opens once the coordinator has ticked and the slots match", () => {
    recordCessionCoordinatorTick(now);
    expect(activationLockVerdict(now, activeEnv)).toEqual({ locked: false });
  });
});

describe("withActivationLock", () => {
  const admitAll: SecondaryRunQuotaGate = () => ({ admissible: true });
  const activeEnv = { PAPERCLIP_RUN_SLOTS: "4", MICROVAC_MAX_CONCURRENT_RUNS: "4" };

  it("refuses with quota_activation_locked before both prerequisites are proven, never reaching the inner gate", () => {
    const gate = withActivationLock(admitAll);
    expect(gate(agent, now)).toEqual({ admissible: false, reason: "quota_activation_locked" });
  });

  it("delegates to the inner gate once the activation lock is proven open", () => {
    recordCessionCoordinatorTick(now);
    process.env.PAPERCLIP_RUN_SLOTS = activeEnv.PAPERCLIP_RUN_SLOTS;
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = activeEnv.MICROVAC_MAX_CONCURRENT_RUNS;
    try {
      const gate = withActivationLock(admitAll);
      expect(gate(agent, now)).toEqual({ admissible: true });
    } finally {
      delete process.env.PAPERCLIP_RUN_SLOTS;
      delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    }
  });

  it("still refuses once open when the inner gate itself refuses (real admission is end to end)", () => {
    recordCessionCoordinatorTick(now);
    process.env.PAPERCLIP_RUN_SLOTS = activeEnv.PAPERCLIP_RUN_SLOTS;
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = activeEnv.MICROVAC_MAX_CONCURRENT_RUNS;
    const refuseAll: SecondaryRunQuotaGate = () => ({ admissible: false, reason: "quota_unknown" });
    try {
      const gate = withActivationLock(refuseAll);
      expect(gate(agent, now)).toEqual({ admissible: false, reason: "quota_unknown" });
    } finally {
      delete process.env.PAPERCLIP_RUN_SLOTS;
      delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    }
  });
});

// MON-1719: an instance that never evaluates a secondary run must stay quiet,
// so the coordinator's liveness ceiling is demand-driven.
describe("cessionCoordinatorLivenessDemanded", () => {
  const admitAll: SecondaryRunQuotaGate = () => ({ admissible: true });

  it("is not demanded before any secondary admission was asked for", () => {
    expect(cessionCoordinatorLivenessDemanded(now)).toBe(false);
  });

  it("is demanded for one proof window after an admission request, then lapses", () => {
    withActivationLock(admitAll)(agent, now);
    expect(cessionCoordinatorLivenessDemanded(now)).toBe(true);
    expect(cessionCoordinatorLivenessDemanded(new Date(now.getTime() + ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS))).toBe(true);
    expect(cessionCoordinatorLivenessDemanded(new Date(now.getTime() + ACTIVATION_LOCK_COORDINATOR_MAX_AGE_MS + 1))).toBe(false);
  });

  it("wakes the coordinator when a request is refused for an unproven coordinator", () => {
    let wakes = 0;
    setCessionCoordinatorWake(() => { wakes += 1; });
    expect(withActivationLock(admitAll)(agent, now)).toEqual({ admissible: false, reason: "quota_activation_locked" });
    expect(wakes).toBe(1);
  });

  it("does not wake a coordinator already proven alive", () => {
    let wakes = 0;
    setCessionCoordinatorWake(() => { wakes += 1; });
    recordCessionCoordinatorTick(now);
    withActivationLock(admitAll)(agent, now);
    expect(wakes).toBe(0);
  });
});
