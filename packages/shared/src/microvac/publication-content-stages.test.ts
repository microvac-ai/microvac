import { describe, expect, it } from "vitest";
import {
  CONTENT_STAGE_PIPELINE_STATUSES,
  InvalidContentStageTransitionError,
  applyStagedContentWrite,
  approveStage,
  cancelPublication,
  createContentStagePublication,
  isContentStageStatus,
  migrateV1PublicationToContentStage,
  nextUnapprovedStage,
  planSend,
  recordStageOutcome,
  reopenRejected,
  rejectCurrentStage,
  restorePublication,
  reworkCurrentStage,
  stagesForType,
  submitForReview,
} from "./publication-content-stages.js";

describe("stages by type (ADR 0042 stages table)", () => {
  it("gives each type its ordered stages, text before media", () => {
    expect(stagesForType("linkedin_text")).toEqual(["text"]);
    expect(stagesForType("linkedin_text_media")).toEqual(["text", "media"]);
    expect(stagesForType("bluesky_text")).toEqual(["text"]);
    expect(stagesForType("short_video")).toEqual(["storyboard", "media"]);
  });

  it("starts a fresh publication as a draft with no stage approved", () => {
    const pub = createContentStagePublication("linkedin_text_media");
    expect(pub.status).toBe("draft");
    expect(pub.stageApprovals).toEqual({});
    expect(nextUnapprovedStage(pub)).toBe("text");
  });
});

describe("the happy path, by type", () => {
  it("walks linkedin_text through text review to scheduled and published", () => {
    let pub = createContentStagePublication("linkedin_text");
    pub = submitForReview(pub, { text: "hello" });
    expect(pub.status).toBe("text_review");

    pub = approveStage(pub, "text");
    expect(pub.status).toBe("send_authorization");

    pub = planSend(pub, new Date("2027-01-10T09:00:00Z"));
    expect(pub.status).toBe("scheduled");

    pub = recordStageOutcome(pub, "published", "https://linkedin.com/posts/example");
    expect(pub.status).toBe("published");
  });

  it("walks linkedin_text_media through text review, back to production, then media review", () => {
    let pub = createContentStagePublication("linkedin_text_media");
    pub = submitForReview(pub, { text: "hello" });
    expect(pub.status).toBe("text_review");

    pub = approveStage(pub, "text");
    expect(pub.status).toBe("in_production"); // media still to produce; approving never skips straight to its review

    pub = submitForReview(pub, { text: "hello", media: "https://example.com/image.png" });
    expect(pub.status).toBe("media_review");

    pub = approveStage(pub, "media");
    expect(pub.status).toBe("send_authorization");
  });

  it("walks short_video through storyboard review before media review", () => {
    let pub = createContentStagePublication("short_video");
    pub = submitForReview(pub, { storyboard: ["panel 1", "panel 2"] });
    expect(pub.status).toBe("storyboard_review");

    pub = approveStage(pub, "storyboard");
    pub = submitForReview(pub, { storyboard: ["panel 1", "panel 2"], media: "https://example.com/video.mp4" });
    expect(pub.status).toBe("media_review");
  });

  it("records to_verify or failed instead of published", () => {
    let pub = approveStage(submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }), "text");
    pub = planSend(pub, new Date());
    expect(recordStageOutcome(pub, "to_verify").status).toBe("to_verify");
    expect(recordStageOutcome(pub, "failed").status).toBe("failed");
  });
});

describe("approving the last stage only reaches planning, never sends (acceptance criterion)", () => {
  it("lands on send_authorization, which authorizes nothing by itself", () => {
    const pub = approveStage(submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }), "text");
    expect(pub.status).toBe("send_authorization");
    expect(() => recordStageOutcome(pub, "published", "https://linkedin.com/posts/example")).toThrow(InvalidContentStageTransitionError);
  });
});

describe("a content whose stage field is empty cannot be submitted (acceptance criterion)", () => {
  it("rejects submitting with a missing field", () => {
    const pub = createContentStagePublication("linkedin_text");
    expect(() => submitForReview(pub, {})).toThrow(InvalidContentStageTransitionError);
  });

  it("rejects submitting with a blank text", () => {
    const pub = createContentStagePublication("linkedin_text");
    expect(() => submitForReview(pub, { text: "   " })).toThrow(InvalidContentStageTransitionError);
  });

  it("rejects submitting storyboard with an empty panel list", () => {
    const pub = createContentStagePublication("short_video");
    expect(() => submitForReview(pub, { storyboard: [] })).toThrow(InvalidContentStageTransitionError);
  });

  it("accepts submitting once the field is filled", () => {
    const pub = createContentStagePublication("linkedin_text");
    expect(submitForReview(pub, { text: "hi" }).status).toBe("text_review");
  });
});

describe("invalid transitions are rejected", () => {
  it("rejects approving a stage the publication is not currently at", () => {
    const pub = createContentStagePublication("linkedin_text"); // still "draft"
    expect(() => approveStage(pub, "text")).toThrow(InvalidContentStageTransitionError);
  });

  it("rejects approving a stage that does not belong to the publication's type", () => {
    const pub = submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }); // status "text_review"
    expect(() => approveStage(pub, "media")).toThrow(InvalidContentStageTransitionError);
  });

  it("rejects planning before every stage is approved", () => {
    let pub = submitForReview(createContentStagePublication("linkedin_text_media"), { text: "hi" });
    pub = approveStage(pub, "text"); // media still pending
    expect(() => planSend(pub, new Date())).toThrow(InvalidContentStageTransitionError);
  });

  it("rejects recording an outcome before the publication is scheduled", () => {
    const pub = submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" });
    expect(() => recordStageOutcome(pub, "published")).toThrow(InvalidContentStageTransitionError);
  });

  it("rejects submitting twice in a row without an approve in between", () => {
    const pub = submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" });
    expect(() => submitForReview(pub, { text: "hi" })).toThrow(InvalidContentStageTransitionError);
  });
});

describe("rework sends the current stage back to production (ADR 0042 transition diagram)", () => {
  it("moves a stage under review back to in_production, same stage", () => {
    const pub = submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" });
    const reworked = reworkCurrentStage(pub);
    expect(reworked.status).toBe("in_production");
    expect(nextUnapprovedStage(reworked)).toBe("text");
  });

  it("rejects rework when not under stage review", () => {
    const pub = createContentStagePublication("linkedin_text"); // "draft"
    expect(() => reworkCurrentStage(pub)).toThrow(InvalidContentStageTransitionError);
  });
});

describe("reject refuses the content for good, only reopen moves it forward (acceptance criteria)", () => {
  it("moves a stage under review to rejected", () => {
    const pub = submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" });
    expect(rejectCurrentStage(pub).status).toBe("rejected");
  });

  it("rejects rejecting when not under stage review", () => {
    const pub = createContentStagePublication("linkedin_text");
    expect(() => rejectCurrentStage(pub)).toThrow(InvalidContentStageTransitionError);
  });

  it("reopens a rejected publication back into production", () => {
    const pub = rejectCurrentStage(submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }));
    expect(reopenRejected(pub).status).toBe("in_production");
  });

  it("rejects reopening a publication that was never rejected", () => {
    const pub = createContentStagePublication("linkedin_text");
    expect(() => reopenRejected(pub)).toThrow(InvalidContentStageTransitionError);
  });
});

describe("content writes merge fields and only reset what they approve over (acceptance criteria)", () => {
  it("keeps approvals when the write only touches the current (not yet approved) stage", () => {
    const pub = submitForReview(createContentStagePublication("linkedin_text_media"), { text: "hi" }); // "text_review"
    const written = applyStagedContentWrite(pub, ["text"]);
    expect(written).toEqual(pub);
  });

  it("resets an approved stage and the later ones when its field is written again", () => {
    let pub = approveStage(submitForReview(createContentStagePublication("linkedin_text_media"), { text: "hi" }), "text");
    pub = submitForReview(pub, { text: "hi", media: "https://example.com/image.png" });
    pub = approveStage(pub, "media"); // status "send_authorization", both stages approved

    const written = applyStagedContentWrite(pub, ["text"]);
    expect(written.status).toBe("in_production");
    expect(written.stageApprovals.text).toBe(false);
    expect(written.stageApprovals.media).toBe(false); // later stage invalidated too
  });

  it("leaves other fields' writes alone: lotKey, postId, sourceIssue never touch stage approvals", () => {
    const pub = approveStage(submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }), "text"); // send_authorization
    const written = applyStagedContentWrite(pub, ["lotKey", "postId", "sourceIssue"]);
    expect(written).toEqual(pub);
  });

  it("stays rejected across a content write; only reopen leaves rejected", () => {
    let pub = approveStage(submitForReview(createContentStagePublication("linkedin_text_media"), { text: "hi" }), "text");
    pub = submitForReview(pub, { text: "hi", media: "https://example.com/image.png" });
    pub = rejectCurrentStage(pub); // rejected on the media stage; text stays approved

    const written = applyStagedContentWrite(pub, ["text"]);
    expect(written.status).toBe("rejected");
    expect(written.stageApprovals.text).toBe(false);
  });

  it("rejects a content write after an immutable outcome", () => {
    let pub = approveStage(submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }), "text");
    pub = recordStageOutcome(planSend(pub, new Date()), "published", "https://linkedin.com/posts/example");
    expect(() => applyStagedContentWrite(pub, ["text"])).toThrow(InvalidContentStageTransitionError);
  });
});

describe("migrateV1PublicationToContentStage (MON-2103 backfill)", () => {
  it("maps a draft (no approvals) to a draft, unchanged", () => {
    expect(migrateV1PublicationToContentStage({ type: "linkedin_text", status: "draft", phaseApprovals: {} })).toEqual({
      status: "draft",
      stageApprovals: {},
    });
  });

  it("maps linkedin_text at editorial_review (its only phase) to text_review", () => {
    expect(migrateV1PublicationToContentStage({ type: "linkedin_text", status: "editorial_review", phaseApprovals: {} })).toEqual({
      status: "text_review",
      stageApprovals: {},
    });
  });

  it("maps linkedin_text_media at media_review (V1's first phase, nothing approved) to text_review — ADR 0042 reverses the order", () => {
    expect(migrateV1PublicationToContentStage({ type: "linkedin_text_media", status: "media_review", phaseApprovals: {} })).toEqual({
      status: "text_review",
      stageApprovals: {},
    });
  });

  it("maps linkedin_text_media at editorial_review with media already approved to text_review, keeping the media approval", () => {
    expect(
      migrateV1PublicationToContentStage({
        type: "linkedin_text_media",
        status: "editorial_review",
        phaseApprovals: { media_review: true },
      }),
    ).toEqual({ status: "text_review", stageApprovals: { media: true } });
  });

  it("maps linkedin_text_media at media_review with text already approved to media_review, keeping the text approval", () => {
    expect(
      migrateV1PublicationToContentStage({
        type: "linkedin_text_media",
        status: "media_review",
        phaseApprovals: { editorial_review: true },
      }),
    ).toEqual({ status: "media_review", stageApprovals: { text: true } });
  });

  it("carries send_authorization over unchanged, with every phase mapped to approved", () => {
    expect(
      migrateV1PublicationToContentStage({
        type: "linkedin_text_media",
        status: "send_authorization",
        phaseApprovals: { editorial_review: true, media_review: true },
      }),
    ).toEqual({ status: "send_authorization", stageApprovals: { text: true, media: true } });
  });

  it.each(["scheduled", "published", "to_verify", "failed"] as const)("carries %s over unchanged", (status) => {
    expect(
      migrateV1PublicationToContentStage({
        type: "linkedin_text",
        status,
        phaseApprovals: { editorial_review: true },
      }),
    ).toEqual({ status, stageApprovals: { text: true } });
  });
});

describe("cancel and restore (ADR 0042 \"Dates\": an approved content can be cancelled)", () => {
  it("includes cancelled among the pipeline statuses", () => {
    expect(CONTENT_STAGE_PIPELINE_STATUSES).toContain("cancelled");
    expect(isContentStageStatus("cancelled")).toBe(true);
  });

  it.each(["send_authorization", "scheduled"] as const)("cancels from %s, keeping stage approvals", (status) => {
    let pub = approveStage(submitForReview(createContentStagePublication("linkedin_text"), { text: "hi" }), "text");
    expect(pub.status).toBe("send_authorization");
    if (status === "scheduled") pub = planSend(pub, new Date("2027-02-01T09:00:00Z"));
    const approvalsBefore = pub.stageApprovals;

    const cancelled = cancelPublication(pub);

    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.stageApprovals).toEqual(approvalsBefore);
  });

  it.each(["draft", "in_production", "text_review", "rejected", "published", "to_verify", "failed"] as const)(
    "refuses to cancel from %s",
    (status) => {
      const pub = { type: "linkedin_text", status, stageApprovals: { text: status !== "draft" && status !== "in_production" } } as const;
      expect(() => cancelPublication(pub)).toThrow(InvalidContentStageTransitionError);
    },
  );

  it("restores a cancelled content back to send_authorization, keeping stage approvals", () => {
    let pub = approveStage(submitForReview(createContentStagePublication("linkedin_text_media"), { text: "hi" }), "text");
    pub = submitForReview(pub, { text: "hi", media: "https://example.com/image.png" });
    pub = approveStage(pub, "media");
    pub = planSend(pub, new Date("2027-02-01T09:00:00Z"));
    const approvalsBefore = pub.stageApprovals;

    const cancelled = cancelPublication(pub);
    const restored = restorePublication(cancelled);

    expect(restored.status).toBe("send_authorization");
    expect(restored.stageApprovals).toEqual(approvalsBefore);
  });

  it.each(["draft", "in_production", "text_review", "rejected", "send_authorization", "scheduled", "published", "to_verify", "failed"] as const)(
    "refuses to restore from %s",
    (status) => {
      const pub = { type: "linkedin_text", status, stageApprovals: {} } as const;
      expect(() => restorePublication(pub)).toThrow(InvalidContentStageTransitionError);
    },
  );
});
