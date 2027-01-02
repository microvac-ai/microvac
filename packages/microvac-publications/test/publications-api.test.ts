import { describe, expect, it, beforeEach } from "vitest";
import { fake } from "./fake-ui.js";
import {
  publicationsApi,
  publicationMediaUrl,
  publicationText,
  publicationStoryboard,
  publicationLotKey,
  scheduledPublications,
  isPublicationProvenPublished,
  isMissedSchedule,
  isVideoMediaUrl,
  type Publication,
} from "../src/publications-api.js";

function makePublication(overrides: Partial<Publication> = {}): Publication {
  return {
    id: "p1",
    companyId: "c1",
    type: "linkedin_text",
    status: "draft",
    stageApprovals: {},
    content: {},
    scheduledAt: null,
    proposedAt: null,
    requestedScheduledAt: null,
    outcomeLink: null,
    version: 1,
    createdByAgentId: null,
    createdByUserId: null,
    createdByRunId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("publications-api (moved into the plugin, MON-2241)", () => {
  beforeEach(() => fake.reset());

  it("calls the facade's api client on the same routes the server exposes", async () => {
    const publication = makePublication();
    fake.responses.set("/companies/c1/publications", [publication]);
    await expect(publicationsApi.list("c1")).resolves.toEqual([publication]);
    expect(fake.calls).toEqual([{ method: "get", path: "/companies/c1/publications" }]);

    fake.responses.set("/companies/c1/publications/p1/approve", publication);
    await publicationsApi.approve("c1", "p1", 1, "looks good");
    expect(fake.calls.at(-1)).toEqual({
      method: "post",
      path: "/companies/c1/publications/p1/approve",
      body: { expectedVersion: 1, comment: "looks good" },
    });
  });

  it("reads media/text/storyboard/lot from the opaque content record (ADR 0042)", () => {
    expect(publicationMediaUrl({ media: "https://x/img.jpg" })).toBe("https://x/img.jpg");
    expect(publicationMediaUrl({})).toBeNull();
    expect(publicationText({ text: "hello" })).toBe("hello");
    expect(publicationText({})).toBe("");
    expect(publicationStoryboard({ storyboard: ["a", "b", 3] })).toEqual(["a", "b"]);
    expect(publicationLotKey({ lotKey: "lot-1" })).toBe("lot-1");
    expect(publicationLotKey({ lotKey: "  " })).toBeNull();
  });

  it("classifies video media by extension (plan decision 26: inline preview)", () => {
    expect(isVideoMediaUrl("https://x/clip.mp4")).toBe(true);
    expect(isVideoMediaUrl("https://x/clip.mp4?x=1")).toBe(true);
    expect(isVideoMediaUrl("https://x/img.jpg")).toBe(false);
  });

  it("sorts scheduled publications by date, oldest first (MON-1650/MON-1789)", () => {
    const later = makePublication({ id: "later", scheduledAt: "2026-02-01T00:00:00.000Z" });
    const earlier = makePublication({ id: "earlier", scheduledAt: "2026-01-01T00:00:00.000Z" });
    const unscheduled = makePublication({ id: "unscheduled", scheduledAt: null });
    expect(scheduledPublications([later, earlier, unscheduled]).map((item) => item.id)).toEqual(["earlier", "later"]);
  });

  it("is proven published only with a verifiable outcome link", () => {
    expect(isPublicationProvenPublished({ status: "published", outcomeLink: "https://proof" })).toBe(true);
    expect(isPublicationProvenPublished({ status: "published", outcomeLink: null })).toBe(false);
    expect(isPublicationProvenPublished({ status: "to_verify", outcomeLink: "https://proof" })).toBe(false);
  });

  it("flags a missed schedule: scheduled date passed with no outcome yet", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    expect(isMissedSchedule({ status: "scheduled", scheduledAt: "2026-05-01T00:00:00.000Z" }, now)).toBe(true);
    expect(isMissedSchedule({ status: "scheduled", scheduledAt: "2026-07-01T00:00:00.000Z" }, now)).toBe(false);
    expect(isMissedSchedule({ status: "published", scheduledAt: "2026-05-01T00:00:00.000Z" }, now)).toBe(false);
  });
});
