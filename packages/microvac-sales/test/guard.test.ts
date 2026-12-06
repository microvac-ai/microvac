import { describe, expect, it } from "vitest";
import { CALIBRATION_SIZE, checkPublication } from "../src/guard.js";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const DAY = 86_400_000;

const mandate = {
  id: "m1",
  productId: "engawa",
  status: "active",
  channels: ["bluesky"],
  maxPerWeek: { bluesky: 2 },
  calibration: false,
  verdicts: [],
};

function published(channel: string, daysAgo: number, mandateId = "m1", contentId = `c-${channel}-${daysAgo}`) {
  return { mandateId, channel, contentId, publishedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString() };
}

const base = { mandate, channel: "bluesky", contentId: "c-new", contentHash: "h1", publications: [], now: NOW };

describe("checkPublication (mandate guard)", () => {
  it("allows a channel of the active mandate under its weekly volume", () => {
    expect(checkPublication(base)).toEqual({ allowed: true, calibrated: false });
  });

  it("refuses without a mandate, or when the mandate is not active", () => {
    expect(checkPublication({ ...base, mandate: null })).toMatchObject({ allowed: false, code: "no_active_mandate" });
    for (const status of ["pending_validation", "rejected", "ended"]) {
      const verdict = checkPublication({ ...base, mandate: { ...mandate, status } });
      expect(verdict).toMatchObject({ allowed: false, code: "no_active_mandate" });
      expect(verdict.allowed === false && verdict.reason).toMatch(/not active/);
    }
  });

  it("refuses a channel outside the mandate, naming the allowed ones", () => {
    const verdict = checkPublication({ ...base, channel: "youtube" });
    expect(verdict).toMatchObject({ allowed: false, code: "channel_not_allowed" });
    expect(verdict.allowed === false && verdict.reason).toContain("bluesky");
  });

  it("refuses an unknown channel even if a mandate lists it", () => {
    const verdict = checkPublication({ ...base, channel: "x", mandate: { ...mandate, channels: ["x"], maxPerWeek: { x: 5 } } });
    expect(verdict).toMatchObject({ allowed: false, code: "channel_not_allowed" });
  });

  it("counts the last 7 days of this mandate and channel only", () => {
    const publications = [
      published("bluesky", 1),
      published("bluesky", 8), // older than 7 days
      published("youtube", 1),
      published("bluesky", 2, "m2"), // another campaign
    ];
    expect(checkPublication({ ...base, publications })).toMatchObject({ allowed: true });
    const full = [...publications, published("bluesky", 6)];
    const verdict = checkPublication({ ...base, publications: full });
    expect(verdict).toMatchObject({ allowed: false, code: "weekly_volume_exceeded" });
    expect(verdict.allowed === false && verdict.reason).toContain("2");
  });

  it("refuses a channel whose weekly maximum is missing or zero", () => {
    expect(checkPublication({ ...base, mandate: { ...mandate, maxPerWeek: {} } })).toMatchObject({ code: "weekly_volume_exceeded" });
    expect(checkPublication({ ...base, mandate: { ...mandate, maxPerWeek: { bluesky: 0 } } })).toMatchObject({ code: "weekly_volume_exceeded" });
  });

  it("refuses a content already published on that channel", () => {
    const verdict = checkPublication({ ...base, publications: [published("bluesky", 1, "m1", "c-new")] });
    expect(verdict).toMatchObject({ allowed: false, code: "already_published" });
  });

  it("refuses when a quota is exhausted", () => {
    const verdict = checkPublication({ ...base, quotaRefusal: "Agent runs quota reached: 81/80 this month." });
    expect(verdict).toEqual({ allowed: false, code: "quota_exceeded", reason: "Agent runs quota reached: 81/80 this month." });
  });

  describe("calibration", () => {
    const calibrating = { ...mandate, calibration: true, maxPerWeek: { bluesky: 20 } };

    it(`asks a verdict for each of the first ${CALIBRATION_SIZE} contents`, () => {
      expect(checkPublication({ ...base, mandate: calibrating })).toMatchObject({ allowed: false, code: "calibration_verdict_required" });
    });

    it("waits while the verdict is pending, refuses a rejected content", () => {
      const pending = { ...calibrating, verdicts: [{ contentId: "c-new", contentHash: "h1", status: "pending" as const, interactionId: "i1" }] };
      expect(checkPublication({ ...base, mandate: pending })).toMatchObject({ allowed: false, code: "calibration_pending" });
      const rejected = { ...calibrating, verdicts: [{ contentId: "c-new", contentHash: "h1", status: "rejected" as const, interactionId: "i1" }] };
      expect(checkPublication({ ...base, mandate: rejected })).toMatchObject({ allowed: false, code: "calibration_rejected" });
    });

    it("publishes an approved content, marked as calibrated", () => {
      const approved = { ...calibrating, verdicts: [{ contentId: "c-new", contentHash: "h1", status: "approved" as const, interactionId: "i1" }] };
      expect(checkPublication({ ...base, mandate: approved })).toEqual({ allowed: true, calibrated: true });
    });

    it("asks again when the content changed since its verdict", () => {
      const approved = { ...calibrating, verdicts: [{ contentId: "c-new", contentHash: "old", status: "approved" as const, interactionId: "i1" }] };
      expect(checkPublication({ ...base, mandate: approved })).toMatchObject({ allowed: false, code: "calibration_verdict_required" });
    });

    it(`stops after ${CALIBRATION_SIZE} published contents of the mandate`, () => {
      const publications = Array.from({ length: CALIBRATION_SIZE }, (_, index) => published("bluesky", 1, "m1", `c${index}`));
      expect(checkPublication({ ...base, mandate: calibrating, publications })).toEqual({ allowed: true, calibrated: false });
    });

    it("checks the channel and the volume before asking a verdict", () => {
      expect(checkPublication({ ...base, channel: "youtube", mandate: calibrating })).toMatchObject({ code: "channel_not_allowed" });
    });
  });
});
