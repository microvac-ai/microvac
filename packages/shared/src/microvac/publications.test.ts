import { describe, expect, it } from "vitest";
import {
  InvalidPublicationTransitionError,
  approvePhase,
  authorizeSend,
  createPublication,
  isAlreadyValidated,
  markContentChanged,
  nextUnapprovedPhase,
  proposeScheduledDate,
  recordOutcome,
  requestRework,
  startValidation,
  validationPhasesForType,
} from "./publications.js";

describe("publication types and phases", () => {
  it("gives linkedin_text fewer phases than linkedin_text_media", () => {
    expect(validationPhasesForType("linkedin_text")).toEqual(["editorial_review"]);
    expect(validationPhasesForType("linkedin_text_media")).toEqual(["media_review", "editorial_review"]);
  });

  it("starts a fresh publication as a draft with no phase approved", () => {
    const pub = createPublication("linkedin_text");
    expect(pub.status).toBe("draft");
    expect(pub.phaseApprovals).toEqual({});
    expect(nextUnapprovedPhase(pub)).toBe("editorial_review");
  });
});

describe("the happy path, by type", () => {
  it("walks linkedin_text through editorial review to scheduled and published", () => {
    let pub = createPublication("linkedin_text");
    pub = startValidation(pub);
    expect(pub.status).toBe("editorial_review");

    pub = approvePhase(pub, "editorial_review");
    expect(pub.status).toBe("send_authorization");
    expect(isAlreadyValidated(pub)).toBe(true);

    pub = authorizeSend(pub);
    expect(pub.status).toBe("scheduled");

    pub = recordOutcome(pub, "published", "https://linkedin.com/posts/example");
    expect(pub.status).toBe("published");
  });

  it("walks linkedin_text_media through media review then editorial review", () => {
    let pub = createPublication("linkedin_text_media");
    pub = startValidation(pub);
    expect(pub.status).toBe("media_review");

    pub = approvePhase(pub, "media_review");
    expect(pub.status).toBe("editorial_review");

    pub = approvePhase(pub, "editorial_review");
    expect(pub.status).toBe("send_authorization");
  });

  it("records to_verify or failed instead of published", () => {
    let pub = createPublication("linkedin_text");
    pub = approvePhase(startValidation(pub), "editorial_review");
    pub = authorizeSend(pub);
    expect(recordOutcome(pub, "to_verify").status).toBe("to_verify");
    expect(recordOutcome(pub, "failed").status).toBe("failed");
  });
});

describe("invalid transitions are rejected (acceptance criterion 1)", () => {
  it("rejects approving a phase the publication is not currently at", () => {
    const pub = createPublication("linkedin_text"); // still "draft"
    expect(() => approvePhase(pub, "editorial_review")).toThrow(InvalidPublicationTransitionError);
  });

  it("rejects approving a phase that does not belong to the publication's type", () => {
    const pub = startValidation(createPublication("linkedin_text")); // status "editorial_review"
    expect(() => approvePhase(pub, "media_review")).toThrow(InvalidPublicationTransitionError);
  });

  it("rejects send authorization before every phase is approved", () => {
    let pub = startValidation(createPublication("linkedin_text_media"));
    pub = approvePhase(pub, "media_review"); // editorial_review still pending
    expect(() => authorizeSend(pub)).toThrow(InvalidPublicationTransitionError);
  });

  it("rejects recording an outcome before the publication is scheduled", () => {
    const pub = startValidation(createPublication("linkedin_text"));
    expect(() => recordOutcome(pub, "published")).toThrow(InvalidPublicationTransitionError);
  });

  it("rejects starting validation twice", () => {
    const pub = startValidation(createPublication("linkedin_text"));
    expect(() => startValidation(pub)).toThrow(InvalidPublicationTransitionError);
  });
});

describe("modifying an already-validated publication (acceptance criterion 2)", () => {
  it("sends a fully validated publication back to its first validation phase", () => {
    let pub = approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review");
    expect(pub.status).toBe("send_authorization");

    pub = markContentChanged(pub);
    expect(pub.status).toBe("editorial_review");
    expect(pub.phaseApprovals.editorial_review).toBeUndefined();
  });

  it("resets a scheduled publication back to validation on content change", () => {
    let pub = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    expect(pub.status).toBe("scheduled");

    pub = markContentChanged(pub);
    expect(pub.status).toBe("editorial_review");
  });

  it("leaves a draft or mid-validation publication unaffected: nothing to redo yet", () => {
    const draft = createPublication("linkedin_text");
    expect(markContentChanged(draft)).toEqual(draft);

    const underReview = startValidation(createPublication("linkedin_text_media"));
    expect(markContentChanged(underReview)).toEqual(underReview);
  });
});

describe("returning to retouche revalidates only the affected phases (acceptance criterion 3)", () => {
  it("keeps the unaffected phase approved when only one phase is sent back", () => {
    let pub = startValidation(createPublication("linkedin_text_media"));
    pub = approvePhase(pub, "media_review");
    pub = approvePhase(pub, "editorial_review");
    expect(pub.status).toBe("send_authorization");

    pub = requestRework(pub, ["editorial_review"]);
    expect(pub.status).toBe("editorial_review");
    expect(pub.phaseApprovals.media_review).toBe(true); // untouched: media was not affected
    expect(pub.phaseApprovals.editorial_review).toBe(false);
  });

  it("sends back to the earlier of two affected phases and revalidates both", () => {
    let pub = startValidation(createPublication("linkedin_text_media"));
    pub = approvePhase(pub, "media_review");
    pub = approvePhase(pub, "editorial_review");

    pub = requestRework(pub, ["media_review", "editorial_review"]);
    expect(pub.status).toBe("media_review");
    expect(pub.phaseApprovals.media_review).toBe(false);
    expect(pub.phaseApprovals.editorial_review).toBe(false);
  });

  it("rejects a phase outside the publication's own type", () => {
    const pub = startValidation(createPublication("linkedin_text"));
    expect(() => requestRework(pub, ["media_review"])).toThrow(InvalidPublicationTransitionError);
  });

  it("rejects rework once the publication is already published", () => {
    let pub = approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review");
    pub = recordOutcome(authorizeSend(pub), "published", "https://linkedin.com/posts/example");
    expect(() => requestRework(pub, ["editorial_review"])).toThrow(InvalidPublicationTransitionError);
  });

  it.each(["published", "to_verify", "failed"] as const)("rejects rework after outcome %s", (outcome) => {
    const scheduled = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    const pub = recordOutcome(scheduled, outcome, outcome === "published" ? "https://linkedin.com/posts/example" : undefined);
    expect(() => requestRework(pub, ["editorial_review"])).toThrow(InvalidPublicationTransitionError);
    expect(() => markContentChanged(pub)).toThrow(InvalidPublicationTransitionError);
  });

  it("invalidates already approved phases when content changes during review", () => {
    const pub = approvePhase(startValidation(createPublication("linkedin_text_media")), "media_review");
    expect(markContentChanged(pub)).toEqual({ type: "linkedin_text_media", status: "media_review", phaseApprovals: {} });
  });

  it("rejects an empty list of affected phases", () => {
    const pub = startValidation(createPublication("linkedin_text"));
    expect(() => requestRework(pub, [])).toThrow(InvalidPublicationTransitionError);
  });
});

describe("a publication is marked published only with a link (MON-1650 acceptance criterion)", () => {
  it("rejects a published outcome without a link", () => {
    const scheduled = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    expect(() => recordOutcome(scheduled, "published")).toThrow(InvalidPublicationTransitionError);
    expect(() => recordOutcome(scheduled, "published", "")).toThrow(InvalidPublicationTransitionError);
    expect(() => recordOutcome(scheduled, "published", "   ")).toThrow(InvalidPublicationTransitionError);
  });

  it("accepts a published outcome with a non-blank link", () => {
    const scheduled = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    expect(recordOutcome(scheduled, "published", "https://linkedin.com/posts/example").status).toBe("published");
  });

  it("never requires a link for to_verify or failed", () => {
    const scheduled = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    expect(recordOutcome(scheduled, "to_verify").status).toBe("to_verify");
    expect(recordOutcome(scheduled, "failed").status).toBe("failed");
  });
});

describe("the scheduled send date is proposed by an agent and modifiable (MON-1650 acceptance criterion)", () => {
  it("accepts a date once send is authorized", () => {
    const scheduled = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    expect(() => proposeScheduledDate(scheduled, new Date("2027-01-10T09:00:00Z"))).not.toThrow();
  });

  it("rejects a date before send authorization", () => {
    const draft = createPublication("linkedin_text");
    expect(() => proposeScheduledDate(draft, new Date())).toThrow(InvalidPublicationTransitionError);
  });

  it("rejects an invalid date", () => {
    const scheduled = authorizeSend(approvePhase(startValidation(createPublication("linkedin_text")), "editorial_review"));
    expect(() => proposeScheduledDate(scheduled, new Date("not-a-date"))).toThrow(InvalidPublicationTransitionError);
  });
});
