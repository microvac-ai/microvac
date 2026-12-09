import { describe, expect, it } from "vitest";
import { contentHash, firstCampaign, settleValidation, settleVerdict, validationDetails } from "../src/mandates.js";

const NOW = new Date("2026-12-10T12:00:00.000Z");

const mandate = {
  id: "m1",
  productId: "engawa",
  target: "Adult A2 learners",
  offer: "19 € for the first 10 buyers",
  tone: "warm",
  channels: ["bluesky", "youtube"],
  maxPerWeek: { bluesky: 3, youtube: 4 },
  budgetEur: 0,
  calibration: true,
  status: "pending_validation" as const,
  issueId: "i1",
  validationInteractionId: "v1",
  verdicts: [],
  createdAt: "2026-12-09T00:00:00.000Z",
  activatedAt: null,
  endedAt: null,
};

describe("mandates", () => {
  it("calibrates the first campaign of a product only", () => {
    expect(firstCampaign([], "engawa")).toBe(true);
    expect(firstCampaign([mandate], "engawa")).toBe(true);
    expect(firstCampaign([{ ...mandate, activatedAt: "2026-12-09T00:00:00.000Z" }], "engawa")).toBe(false);
    expect(firstCampaign([{ ...mandate, activatedAt: "x" }], "kit")).toBe(true);
  });

  it("puts the whole mandate in the validation card", () => {
    const details = validationDetails(mandate, { name: "Engawa", pageUrl: "https://kitsunewisp.com/engawa" });
    expect(details).toContain("**Channels and maximum volume:** bluesky: 3/week, youtube: 4/week");
    expect(details).toContain("**Budget:** 0 €");
    expect(details).toContain("first 5 contents");
  });

  it("activates on an accepted card, rejects otherwise, waits while pending", () => {
    expect(settleValidation(mandate, { status: "pending", outcome: null }, NOW)).toBe(mandate);
    expect(settleValidation(mandate, { status: "answered", outcome: "accepted" }, NOW)).toMatchObject({ status: "active", activatedAt: NOW.toISOString() });
    expect(settleValidation(mandate, { status: "answered", outcome: "rejected" }, NOW)).toMatchObject({ status: "rejected", activatedAt: null });
    expect(settleValidation(mandate, { status: "accepted", outcome: null }, NOW).status).toBe("active");
    expect(settleValidation(mandate, { status: "cancelled", outcome: "withdrawn" }, NOW).status).toBe("rejected");
    const active = { ...mandate, status: "active" as const };
    expect(settleValidation(active, { status: "answered", outcome: "rejected" }, NOW)).toBe(active);
  });

  it("settles a calibration verdict", () => {
    const verdict = { contentId: "c1", contentHash: "h", status: "pending" as const, interactionId: "i" };
    expect(settleVerdict(verdict, { status: "pending", outcome: null })).toBe(verdict);
    expect(settleVerdict(verdict, { status: "answered", outcome: "accepted" }).status).toBe("approved");
    expect(settleVerdict(verdict, { status: "answered", outcome: "rejected" }).status).toBe("rejected");
  });

  it("fingerprints a content by its text, title and media", () => {
    const base = { text: "hello", title: null, videoAssetId: null };
    expect(contentHash(base)).toBe(contentHash({ text: "hello" }));
    expect(contentHash(base)).toMatch(/^[0-9a-f]{8}$/);
    expect(contentHash({ ...base, text: "hello!" })).not.toBe(contentHash(base));
    expect(contentHash({ ...base, videoAssetId: "a" })).not.toBe(contentHash(base));
  });
});
