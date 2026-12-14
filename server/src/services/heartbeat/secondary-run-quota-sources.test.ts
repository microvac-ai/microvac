import { afterEach, describe, expect, it, vi } from "vitest";
import type { SecondaryRunQuotaAgent, SecondaryRunQuotaGate } from "./secondary-run-admission.js";
import { currentSecondaryRunQuotaGate, quotaUnknownGate } from "./secondary-run-admission.js";
import { recordCessionCoordinatorTick, resetCessionCoordinatorTickForTests } from "./secondary-run-activation-lock.js";
import { composeQuotaSources, resetSecondaryRunQuotaSourcesForTests, setSecondaryRunQuotaSource } from "./secondary-run-quota-sources.js";

const agent = { id: "agent-1", companyId: "company-1" } as SecondaryRunQuotaAgent;
const now = new Date("2026-01-01T00:00:00Z");
const admits: SecondaryRunQuotaGate = () => ({ admissible: true });
const unknown: SecondaryRunQuotaGate = () => ({ admissible: false, reason: "quota_unknown" });
const overThreshold: SecondaryRunQuotaGate = () => ({ admissible: false, reason: "quota_at_or_over_threshold" });

function openActivationLock() {
  vi.stubEnv("PAPERCLIP_RUN_SLOTS", "4");
  vi.stubEnv("MICROVAC_MAX_CONCURRENT_RUNS", "4");
  recordCessionCoordinatorTick(now);
}

afterEach(() => {
  resetSecondaryRunQuotaSourcesForTests();
  resetCessionCoordinatorTickForTests();
  vi.unstubAllEnvs();
});

describe("setSecondaryRunQuotaSource (MON-1724)", () => {
  it("keeps the default fail-closed gate while no source is installed", () => {
    expect(currentSecondaryRunQuotaGate()).toBe(quotaUnknownGate);
  });

  it("installs every source behind the activation lock", () => {
    setSecondaryRunQuotaSource("collector", admits);
    expect(currentSecondaryRunQuotaGate()(agent, now)).toEqual({ admissible: false, reason: "quota_activation_locked" });
    openActivationLock();
    expect(currentSecondaryRunQuotaGate()(agent, now)).toEqual({ admissible: true });
  });

  it("does not lift the lock when a second source arrives after the first", () => {
    setSecondaryRunQuotaSource("prometheus", admits);
    setSecondaryRunQuotaSource("collector", admits);
    expect(currentSecondaryRunQuotaGate()(agent, now)).toEqual({ admissible: false, reason: "quota_activation_locked" });
  });

  it("falls back to the default gate once every source is removed", () => {
    setSecondaryRunQuotaSource("collector", admits);
    setSecondaryRunQuotaSource("collector", null);
    expect(currentSecondaryRunQuotaGate()).toBe(quotaUnknownGate);
  });
});

describe("composeQuotaSources (MON-1724)", () => {
  it("is unknown when every source knows nothing about the agent", () => {
    expect(composeQuotaSources([unknown, unknown])(agent, now)).toEqual({ admissible: false, reason: "quota_unknown" });
  });

  it("admits when one source admits and the other knows nothing about the agent", () => {
    expect(composeQuotaSources([unknown, admits])(agent, now)).toEqual({ admissible: true });
    expect(composeQuotaSources([admits, unknown])(agent, now)).toEqual({ admissible: true });
  });

  it("refuses when any source holding a reading refuses, even if another admits", () => {
    expect(composeQuotaSources([admits, overThreshold])(agent, now)).toEqual({ admissible: false, reason: "quota_at_or_over_threshold" });
    expect(composeQuotaSources([overThreshold, admits])(agent, now)).toEqual({ admissible: false, reason: "quota_at_or_over_threshold" });
  });
});
