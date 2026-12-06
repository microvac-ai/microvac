import { describe, expect, it } from "vitest";
import { DEFAULT_QUOTAS, dueAlerts, monthKey, monthStart, quotaStatus, reserveCharacters, rollUsage, runsRefusal } from "../src/quotas.js";

const NOW = new Date("2026-12-10T12:00:00.000Z");

describe("quotas", () => {
  it("defaults to the ADR 0027 limits", () => {
    expect(DEFAULT_QUOTAS).toEqual({ elevenlabsCharsPerMonth: 30_000, agentRunsPerMonth: 80, alertRatio: 0.8 });
  });

  it("works on UTC calendar months", () => {
    expect(monthKey(NOW)).toBe("2026-12");
    expect(monthKey(new Date("2027-01-01T00:00:00.000Z"))).toBe("2027-01");
    expect(monthStart(NOW).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("gives a level: ok, alert from 80 %, exceeded beyond the limit", () => {
    expect(quotaStatus(10, 80, 0.8)).toEqual({ used: 10, limit: 80, ratio: 0.125, level: "ok" });
    expect(quotaStatus(64, 80, 0.8).level).toBe("alert");
    expect(quotaStatus(80, 80, 0.8).level).toBe("alert");
    expect(quotaStatus(81, 80, 0.8).level).toBe("exceeded");
    expect(quotaStatus(0, 0, 0.8)).toEqual({ used: 0, limit: 0, ratio: 0, level: "ok" });
  });

  it("resets the usage when the month changes", () => {
    const usage = { month: "2026-11", elevenlabsChars: 29_000, alerts: ["elevenlabs"] };
    expect(rollUsage(usage, NOW)).toEqual({ month: "2026-12", elevenlabsChars: 0, alerts: [] });
    expect(rollUsage({ month: "2026-12", elevenlabsChars: 5, alerts: [] }, NOW)).toEqual({ month: "2026-12", elevenlabsChars: 5, alerts: [] });
    expect(rollUsage(undefined, NOW)).toEqual({ month: "2026-12", elevenlabsChars: 0, alerts: [] });
  });

  it("reserves ElevenLabs characters up to the limit, never beyond", () => {
    const usage = { month: "2026-12", elevenlabsChars: 29_000, alerts: [] };
    expect(reserveCharacters(usage, 1_000, 30_000, NOW)).toEqual({ ok: true, usage: { ...usage, elevenlabsChars: 30_000 } });
    const refused = reserveCharacters(usage, 1_001, 30_000, NOW);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reason).toBe("ElevenLabs quota: 29000 + 1001 characters would exceed 30000 this month.");
  });

  it("reserves on a fresh month even if last month was full", () => {
    const usage = { month: "2026-11", elevenlabsChars: 30_000, alerts: ["elevenlabs"] };
    expect(reserveCharacters(usage, 500, 30_000, NOW)).toEqual({ ok: true, usage: { month: "2026-12", elevenlabsChars: 500, alerts: [] } });
  });

  it("refuses runs beyond the monthly limit only", () => {
    expect(runsRefusal(80, 80)).toBeNull();
    expect(runsRefusal(81, 80)).toBe("Agent runs quota reached: 81/80 this month.");
  });

  it("alerts once per quota and month, from the alert ratio", () => {
    const statuses = { elevenlabs: quotaStatus(24_000, 30_000, 0.8), agentRuns: quotaStatus(10, 80, 0.8) };
    expect(dueAlerts({ month: "2026-12", elevenlabsChars: 24_000, alerts: [] }, statuses)).toEqual(["elevenlabs"]);
    expect(dueAlerts({ month: "2026-12", elevenlabsChars: 24_000, alerts: ["elevenlabs"] }, statuses)).toEqual([]);
    const both = { elevenlabs: quotaStatus(30_000, 30_000, 0.8), agentRuns: quotaStatus(90, 80, 0.8) };
    expect(dueAlerts({ month: "2026-12", elevenlabsChars: 30_000, alerts: [] }, both)).toEqual(["elevenlabs", "agentRuns"]);
  });
});
