/**
 * Content stage review and planning (MON-2094, ADR 0042).
 *
 * ADR 0042 (`docs/microvac/adr/0042-content-stage-review-and-planning.md`)
 * replaces the Publications V1 validation-phase guard (`./publications.js`)
 * with content stages: each type has an ordered list of stages, each stage is
 * produced then reviewed, and a stage's content field is named after the
 * stage itself (`text`, `media`, `storyboard` — ADR 0042 does not pin a JSON
 * key, this module does, as the one place every caller must agree on it).
 *
 * This module is additive: Publications V1 (`./publications.js`) keeps
 * running the current Publications page and its routes untouched. The
 * server-side cutover (new routes, the append-only verdict log, the
 * migration of existing data) is tracked by MON-2103, MON-2104 and MON-2105;
 * `./publications.js` is deleted once that cutover lands.
 *
 * Like `./publications.js`, the stages and transitions here are a real code
 * guard, not a documentary convention: every move goes through this module.
 */

/** Publication types that go through content-stage review (ADR 0042 stages table). */
export const CONTENT_STAGE_PUBLICATION_TYPES = ["linkedin_text", "linkedin_text_media", "bluesky_text", "short_video"] as const;
export type ContentStagePublicationType = (typeof CONTENT_STAGE_PUBLICATION_TYPES)[number];

export function isContentStagePublicationType(value: unknown): value is ContentStagePublicationType {
  return typeof value === "string" && (CONTENT_STAGE_PUBLICATION_TYPES as readonly string[]).includes(value);
}

/** The three stage kinds used across every type (ADR 0042 stages table). */
export const PUBLICATION_STAGE_IDS = ["text", "media", "storyboard"] as const;
export type PublicationStageId = (typeof PUBLICATION_STAGE_IDS)[number];

export function isPublicationStageId(value: unknown): value is PublicationStageId {
  return typeof value === "string" && (PUBLICATION_STAGE_IDS as readonly string[]).includes(value);
}

/**
 * Ordered stages per type (ADR 0042 stages table). `linkedin_text_media`
 * reviews the text before the media — the image is made from the text — the
 * reverse of Publications V1's `media_review` then `editorial_review`.
 */
export const PUBLICATION_STAGES_BY_TYPE: Readonly<Record<ContentStagePublicationType, readonly PublicationStageId[]>> = {
  linkedin_text: ["text"],
  linkedin_text_media: ["text", "media"],
  bluesky_text: ["text"],
  short_video: ["storyboard", "media"],
};

export function stagesForType(type: ContentStagePublicationType): readonly PublicationStageId[] {
  return PUBLICATION_STAGES_BY_TYPE[type];
}

/** Pipeline statuses surrounding stage review (ADR 0042 transition diagram). */
export const CONTENT_STAGE_PIPELINE_STATUSES = [
  "draft",
  "in_production",
  "rejected",
  "send_authorization",
  "scheduled",
  "cancelled",
  "published",
  "to_verify",
  "failed",
] as const;
export type ContentStagePipelineStatus = (typeof CONTENT_STAGE_PIPELINE_STATUSES)[number];

/** `"<stage>_review"` for every stage id (ADR 0042: `<stage>_review` is the status while that stage is judged). */
export type ContentStageReviewStatus = `${PublicationStageId}_review`;

export type ContentStageStatus = ContentStagePipelineStatus | ContentStageReviewStatus;

/** Exported for the V1 → ADR 0042 migration (MON-2103, `migrateV1PublicationToContentStage` below), not only used internally. */
export function reviewStatusForStage(stage: PublicationStageId): ContentStageReviewStatus {
  return `${stage}_review`;
}

export function isContentStageStatus(value: unknown): value is ContentStageStatus {
  if (typeof value !== "string") return false;
  if ((CONTENT_STAGE_PIPELINE_STATUSES as readonly string[]).includes(value)) return true;
  return (PUBLICATION_STAGE_IDS as readonly string[]).some((stage) => value === reviewStatusForStage(stage as PublicationStageId));
}

/** Terminal fulfillment outcomes recorded once a scheduled publication is attempted (same contract as Publications V1). */
export const CONTENT_STAGE_OUTCOMES = ["published", "to_verify", "failed"] as const;
export type ContentStageOutcome = (typeof CONTENT_STAGE_OUTCOMES)[number];

/** Raised by every guard in this module on a transition the publication's type or current state does not allow. */
export class InvalidContentStageTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidContentStageTransitionError";
  }
}

/** Per-stage approval, keyed by the stages of the publication's own type. */
export type ContentStageApprovals = Partial<Record<PublicationStageId, boolean>>;

/** The guarded state of one publication under content-stage review. Persisted as-is; this module is the only writer of `status`. */
export interface ContentStageState {
  type: ContentStagePublicationType;
  status: ContentStageStatus;
  stageApprovals: ContentStageApprovals;
}

/** A fresh publication: draft, no stage approved yet. */
export function createContentStagePublication(type: ContentStagePublicationType): ContentStageState {
  return { type, status: "draft", stageApprovals: {} };
}

/** The first stage of the type's pipeline that is not yet approved, or null once all are approved (ADR 0042: "computed and not stored twice"). */
export function nextUnapprovedStage(state: Pick<ContentStageState, "type" | "stageApprovals">): PublicationStageId | null {
  return stagesForType(state.type).find((stage) => !state.stageApprovals[stage]) ?? null;
}

function requireStageOfType(type: ContentStagePublicationType, stage: PublicationStageId): void {
  if (!stagesForType(type).includes(stage)) {
    throw new InvalidContentStageTransitionError(`Stage "${stage}" is not part of publication type "${type}"`);
  }
}

/** Whether a stage's content value counts as present. Blank text, a blank URL, or an empty list of storyboard panels are all "nothing to submit". */
export function isStageContentBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Moves a draft, or a publication back in production, into review of its
 * next unapproved stage (ADR 0042: `draft | in_production --submit-->
 * <stage>_review`). Rejects a publication whose stage field is empty
 * (acceptance criterion: a content whose stage field is empty cannot be
 * submitted to review) and one with no stage left to submit.
 */
export function submitForReview(state: ContentStageState, content: Readonly<Record<string, unknown>>): ContentStageState {
  if (state.status !== "draft" && state.status !== "in_production") {
    throw new InvalidContentStageTransitionError(`Cannot submit for review: publication is at status "${state.status}", expected "draft" or "in_production"`);
  }
  const stage = nextUnapprovedStage(state);
  if (!stage) {
    throw new InvalidContentStageTransitionError(`Cannot submit for review: every stage of type "${state.type}" is already approved`);
  }
  if (isStageContentBlank(content[stage])) {
    throw new InvalidContentStageTransitionError(`Cannot submit for review: field "${stage}" is empty`);
  }
  return { ...state, status: reviewStatusForStage(stage) };
}

/**
 * Approves the publication's current stage (ADR 0042: `<stage>_review
 * --approve--> in_production (next stage) | send_authorization (no stage
 * left)`). The publication must actually be under review of that stage;
 * approving out of order, an unknown stage, or a stage of a different type
 * is rejected. Approving never authorizes sending — the next step is
 * producing the next stage, or Planning once every stage is approved.
 */
export function approveStage(state: ContentStageState, stage: PublicationStageId): ContentStageState {
  requireStageOfType(state.type, stage);
  if (state.status !== reviewStatusForStage(stage)) {
    throw new InvalidContentStageTransitionError(`Cannot approve stage "${stage}": publication is at status "${state.status}"`);
  }
  const stageApprovals: ContentStageApprovals = { ...state.stageApprovals, [stage]: true };
  const next = nextUnapprovedStage({ type: state.type, stageApprovals });
  return { ...state, stageApprovals, status: next ? "in_production" : "send_authorization" };
}

/** Sends the current stage back for rework (ADR 0042: `<stage>_review --rework(comment)--> in_production (same stage)`). The comment itself is required by the caller (a verdict with no comment cannot be recorded — see the verdict log). */
export function reworkCurrentStage(state: ContentStageState): ContentStageState {
  const stage = currentReviewStage(state);
  if (!stage) {
    throw new InvalidContentStageTransitionError(`Cannot request rework: publication is at status "${state.status}", not under stage review`);
  }
  return { ...state, status: "in_production" };
}

/** Refuses the content for good (ADR 0042: `<stage>_review --reject(comment)--> rejected`). Only `reopen` can move it forward again. */
export function rejectCurrentStage(state: ContentStageState): ContentStageState {
  const stage = currentReviewStage(state);
  if (!stage) {
    throw new InvalidContentStageTransitionError(`Cannot reject: publication is at status "${state.status}", not under stage review`);
  }
  return { ...state, status: "rejected" };
}

/** Reopens a rejected publication for a new round of production (ADR 0042: `rejected --reopen--> in_production`). */
export function reopenRejected(state: ContentStageState): ContentStageState {
  if (state.status !== "rejected") {
    throw new InvalidContentStageTransitionError(`Cannot reopen: publication is at status "${state.status}", expected "rejected"`);
  }
  return { ...state, status: "in_production" };
}

/** The stage currently under review, or null when the publication is not at a `<stage>_review` status. Exported for the verdict writer (port.ts), which must know which stage a rework/reject/reopen verdict judged. */
export function currentReviewStage(state: Pick<ContentStageState, "type" | "status">): PublicationStageId | null {
  return (stagesForType(state.type) as readonly PublicationStageId[]).find((stage) => state.status === reviewStatusForStage(stage)) ?? null;
}

/**
 * Plans the send: the one human action that authorizes sending and stores
 * the date, atomically (ADR 0042: "Setting its date is the second approval").
 * Only valid once every stage is approved (`status === "send_authorization"`).
 */
export function planSend(state: ContentStageState, scheduledAt: Date): ContentStageState {
  if (state.status !== "send_authorization") {
    throw new InvalidContentStageTransitionError(`Cannot plan: publication is at status "${state.status}", expected "send_authorization" (every stage approved)`);
  }
  if (Number.isNaN(scheduledAt.getTime())) {
    throw new InvalidContentStageTransitionError("Cannot plan: invalid date");
  }
  return { ...state, status: "scheduled" };
}

/**
 * Records the fulfillment outcome of a scheduled publication. A `published`
 * outcome requires a non-blank verifiable link, same contract as
 * Publications V1 (ADR 0042: "Outcomes stay immutable" once recorded).
 */
export function recordStageOutcome(state: ContentStageState, outcome: ContentStageOutcome, link?: string | null): ContentStageState {
  if (state.status !== "scheduled") {
    throw new InvalidContentStageTransitionError(`Cannot record an outcome: publication is at status "${state.status}", expected "scheduled"`);
  }
  if (outcome === "published" && (!link || link.trim().length === 0)) {
    throw new InvalidContentStageTransitionError('Cannot record outcome "published" without a verifiable link; use "to_verify" instead');
  }
  return { ...state, status: outcome };
}

/**
 * Cancels a content whose send is authorized or already planned (ADR 0042
 * "Dates": "an approved content can be cancelled" — "send_authorization |
 * scheduled --cancel--> cancelled"). Stage approvals are untouched: a
 * restored content resumes exactly where it was authorized. The caller
 * (service layer) is responsible for clearing the stored date and
 * authorization and for not waking any agent at the former deadline — this
 * pure guard only tracks `status`.
 */
export function cancelPublication(state: ContentStageState): ContentStageState {
  if (state.status !== "send_authorization" && state.status !== "scheduled") {
    throw new InvalidContentStageTransitionError(`Cannot cancel: publication is at status "${state.status}", expected "send_authorization" or "scheduled"`);
  }
  return { ...state, status: "cancelled" };
}

/**
 * Restores a cancelled content back to Planning, waiting for a date (ADR
 * 0042 "Dates": "Restoring sends the content back to Planning, waiting for
 * a date" — "cancelled --restore--> send_authorization"). Stage approvals
 * are untouched.
 */
export function restorePublication(state: ContentStageState): ContentStageState {
  if (state.status !== "cancelled") {
    throw new InvalidContentStageTransitionError(`Cannot restore: publication is at status "${state.status}", expected "cancelled"`);
  }
  return { ...state, status: "send_authorization" };
}

/**
 * Applies a content write (acceptance criteria: writing the field of the
 * current stage keeps earlier approvals; writing the field of an approved
 * stage resets that stage and the later ones). `changedFields` is every key
 * the write touches; keys that are not a stage field of this type (`lotKey`,
 * `postId`, `sourceIssue`...) are ignored here — the merge itself, which
 * never drops a field the write does not name, is the caller's job.
 *
 * A publication stays `rejected` across a content write: only an explicit
 * `reopen` leaves that status (ADR 0042 keeps reopening a distinct, human
 * action), so a write only clears the stage approvals it affects.
 */
export function applyStagedContentWrite(state: ContentStageState, changedFields: readonly string[]): ContentStageState {
  if ((CONTENT_STAGE_OUTCOMES as readonly string[]).includes(state.status)) {
    throw new InvalidContentStageTransitionError(`Cannot change content after outcome "${state.status}"`);
  }
  const stages = stagesForType(state.type);
  const affectedApprovedIndexes = changedFields
    .filter((field): field is PublicationStageId => isPublicationStageId(field) && stages.includes(field) && state.stageApprovals[field] === true)
    .map((stage) => stages.indexOf(stage));
  if (affectedApprovedIndexes.length === 0) return state;

  const resetFrom = Math.min(...affectedApprovedIndexes);
  const stageApprovals: ContentStageApprovals = { ...state.stageApprovals };
  for (let i = resetFrom; i < stages.length; i += 1) stageApprovals[stages[i] as PublicationStageId] = false;

  if (state.status === "rejected") return { ...state, stageApprovals };
  return { ...state, stageApprovals, status: "in_production" };
}

/**
 * One verdict a human actor records against one stage of one publication
 * (ADR 0042 "Verdicts", MON-2103's append-only `publication_verdicts` table).
 * `reopen` only applies to a `rejected` publication; the other three apply
 * to whichever stage is currently under review.
 */
export const PUBLICATION_VERDICT_DECISIONS = ["approve", "rework", "reject", "reopen"] as const;
export type PublicationVerdictDecision = (typeof PUBLICATION_VERDICT_DECISIONS)[number];

export function isPublicationVerdictDecision(value: unknown): value is PublicationVerdictDecision {
  return typeof value === "string" && (PUBLICATION_VERDICT_DECISIONS as readonly string[]).includes(value);
}

/**
 * Migrates one Publications V1 row (MON-1648) to its ADR 0042 content-stage
 * equivalent (MON-2103's backfill). V1's `phaseApprovals`, keyed
 * `media_review`/`editorial_review`, becomes `stageApprovals` keyed
 * `media`/`text` — the same judged content, renamed (`editorial_review`
 * judges the copy, i.e. the `text` stage; `media_review` judges the `media`
 * stage).
 *
 * A status that is literally `media_review` or `editorial_review` is
 * recomputed from the new stage order rather than reused as-is: ADR 0042
 * reverses `linkedin_text_media`'s order (text review before media review,
 * `stagesForType` above), so the gate actually still open can differ from
 * the one V1 names. Every other V1 status (`draft`, `send_authorization`,
 * `scheduled`, `published`, `to_verify`, `failed`) is a pipeline status both
 * models share unchanged, so it carries over as-is; the approvals mapped
 * above already come out right for it too, since V1 never reaches
 * `send_authorization` or beyond without every one of its validation phases
 * approved.
 */
export function migrateV1PublicationToContentStage(input: {
  type: ContentStagePublicationType;
  status: string;
  phaseApprovals: Partial<Record<"media_review" | "editorial_review", boolean>>;
}): { status: ContentStageStatus; stageApprovals: ContentStageApprovals } {
  const stageApprovals: ContentStageApprovals = {};
  if (input.phaseApprovals.editorial_review) stageApprovals.text = true;
  if (input.phaseApprovals.media_review) stageApprovals.media = true;

  if (input.status !== "media_review" && input.status !== "editorial_review") {
    return { status: input.status as ContentStageStatus, stageApprovals };
  }
  const stage = nextUnapprovedStage({ type: input.type, stageApprovals });
  return { status: stage ? reviewStatusForStage(stage) : "send_authorization", stageApprovals };
}
