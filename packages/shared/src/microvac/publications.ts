/**
 * Publications V1 — data model and status guard (MON-1648, plan of MON-1545).
 *
 * A publication is a social-network post that advances through validation
 * phases predefined by its type, then a send authorization, before it is
 * scheduled and finally fulfilled. The phases are a real code guard, not a
 * documentary convention: every move between phases goes through this module.
 *
 * Out of scope here (left to the follow-up tickets of MON-1545's plan): the
 * Publications page, the scheduled-send plugin, and real connectors.
 */

/** Predefined publication types (plan decision 6, 20). More may be added as connectors are specified. */
export const PUBLICATION_TYPES = ["linkedin_text", "linkedin_text_media"] as const;
export type PublicationType = (typeof PUBLICATION_TYPES)[number];

export function isPublicationType(value: unknown): value is PublicationType {
  return typeof value === "string" && (PUBLICATION_TYPES as readonly string[]).includes(value);
}

/**
 * Validation phases a publication can go through before send authorization.
 * `media_review` checks the attached media (plan decision 26: inline preview,
 * not a bare link); `editorial_review` checks the copy. Every type uses a
 * subset of these, in the order `PUBLICATION_PHASES_BY_TYPE` gives it.
 */
export const PUBLICATION_VALIDATION_PHASES = ["media_review", "editorial_review"] as const;
export type PublicationValidationPhase = (typeof PUBLICATION_VALIDATION_PHASES)[number];

export function isPublicationValidationPhase(value: unknown): value is PublicationValidationPhase {
  return typeof value === "string" && (PUBLICATION_VALIDATION_PHASES as readonly string[]).includes(value);
}

/**
 * Ordered validation phases per type (plan decision 20: predefined phases by
 * type, not a freely composable state machine). `linkedin_text` skips the
 * media review it has no use for; `linkedin_text_media` adds it first.
 */
export const PUBLICATION_PHASES_BY_TYPE: Readonly<Record<PublicationType, readonly PublicationValidationPhase[]>> = {
  linkedin_text: ["editorial_review"],
  linkedin_text_media: ["media_review", "editorial_review"],
};

export function validationPhasesForType(type: PublicationType): readonly PublicationValidationPhase[] {
  return PUBLICATION_PHASES_BY_TYPE[type];
}

/**
 * Publication status (ticket description): brouillon → validation éditoriale
 * → autorisation d'envoi → programmé → publié/à vérifier/échec. A status that
 * is a validation phase id means "currently at that validation gate"; the
 * other values are the surrounding pipeline stages.
 */
export const PUBLICATION_PIPELINE_STATUSES = [
  "draft",
  "send_authorization",
  "scheduled",
  "published",
  "to_verify",
  "failed",
] as const;
export type PublicationPipelineStatus = (typeof PUBLICATION_PIPELINE_STATUSES)[number];

export type PublicationStatus = PublicationPipelineStatus | PublicationValidationPhase;

export function isPublicationStatus(value: unknown): value is PublicationStatus {
  return (
    typeof value === "string" &&
    ((PUBLICATION_PIPELINE_STATUSES as readonly string[]).includes(value) || isPublicationValidationPhase(value))
  );
}

/** Terminal fulfillment outcomes recorded once a scheduled publication is attempted (plan decisions 14, 15). */
export const PUBLICATION_OUTCOMES = ["published", "to_verify", "failed"] as const;
export type PublicationOutcome = (typeof PUBLICATION_OUTCOMES)[number];

/** Raised by every guard in this module on a transition the publication's type or current state does not allow. */
export class InvalidPublicationTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPublicationTransitionError";
  }
}

/** Per-phase approval, keyed by the phases of the publication's own type. */
export type PublicationPhaseApprovals = Partial<Record<PublicationValidationPhase, boolean>>;

/** The guarded state of one publication. Persisted as-is; this module is the only writer of `status`. */
export interface PublicationState {
  type: PublicationType;
  status: PublicationStatus;
  phaseApprovals: PublicationPhaseApprovals;
}

/** A fresh publication: draft, no phase approved yet. */
export function createPublication(type: PublicationType): PublicationState {
  return { type, status: "draft", phaseApprovals: {} };
}

/** The first phase of the type's pipeline that is not yet approved, or null once all are approved. */
export function nextUnapprovedPhase(state: Pick<PublicationState, "type" | "phaseApprovals">): PublicationValidationPhase | null {
  return validationPhasesForType(state.type).find((phase) => !state.phaseApprovals[phase]) ?? null;
}

/** Whether every validation phase of the type has been approved. */
function allPhasesApproved(state: Pick<PublicationState, "type" | "phaseApprovals">): boolean {
  return nextUnapprovedPhase(state) === null;
}

/** A publication counts as already validated once it has cleared every phase (send authorization onward). */
export function isAlreadyValidated(state: Pick<PublicationState, "status">): boolean {
  return (["send_authorization", "scheduled", "published", "to_verify", "failed"] as PublicationStatus[]).includes(state.status);
}

function requirePhaseOfType(type: PublicationType, phase: PublicationValidationPhase): void {
  if (!validationPhasesForType(type).includes(phase)) {
    throw new InvalidPublicationTransitionError(`Phase "${phase}" is not part of publication type "${type}"`);
  }
}

/**
 * Approves the publication's current validation phase. The publication must
 * actually be at that phase (status === phase); approving out of order, an
 * unknown phase, or a phase of a different type is rejected. Moves the status
 * to the next unapproved phase, or to `send_authorization` once all phases of
 * the type are approved.
 */
export function approvePhase(state: PublicationState, phase: PublicationValidationPhase): PublicationState {
  requirePhaseOfType(state.type, phase);
  if (state.status !== phase) {
    throw new InvalidPublicationTransitionError(
      `Cannot approve phase "${phase}": publication is at status "${state.status}"`,
    );
  }
  const phaseApprovals: PublicationPhaseApprovals = { ...state.phaseApprovals, [phase]: true };
  const next = nextUnapprovedPhase({ type: state.type, phaseApprovals });
  return { ...state, phaseApprovals, status: next ?? "send_authorization" };
}

/** Moves a draft into its type's first validation phase. */
export function startValidation(state: PublicationState): PublicationState {
  if (state.status !== "draft") {
    throw new InvalidPublicationTransitionError(`Cannot start validation: publication is at status "${state.status}", not "draft"`);
  }
  const first = validationPhasesForType(state.type)[0];
  if (!first) throw new InvalidPublicationTransitionError(`Publication type "${state.type}" has no validation phases`);
  return { ...state, status: first };
}

/** Grants send authorization (plan decision 17: distinct from, and after, editorial validation). */
export function authorizeSend(state: PublicationState): PublicationState {
  if (state.status !== "send_authorization") {
    throw new InvalidPublicationTransitionError(
      `Cannot authorize send: publication is at status "${state.status}", expected "send_authorization" (all phases approved)`,
    );
  }
  if (!allPhasesApproved(state)) {
    throw new InvalidPublicationTransitionError("Cannot authorize send: not every validation phase is approved");
  }
  return { ...state, status: "scheduled" };
}

/**
 * Records the fulfillment outcome of a scheduled publication (plan decisions
 * 14, 15: no automatic retry). A `published` outcome requires a non-blank
 * verifiable link (plan decision 5: "un envoi n'est publié qu'avec un lien
 * vérifiable"; otherwise it is `to_verify`, not `published`) — reject it here
 * so no call path can mark a publication published without one.
 */
export function recordOutcome(state: PublicationState, outcome: PublicationOutcome, link?: string | null): PublicationState {
  if (state.status !== "scheduled") {
    throw new InvalidPublicationTransitionError(`Cannot record an outcome: publication is at status "${state.status}", expected "scheduled"`);
  }
  if (outcome === "published" && (!link || link.trim().length === 0)) {
    throw new InvalidPublicationTransitionError('Cannot record outcome "published" without a verifiable link; use "to_verify" instead');
  }
  return { ...state, status: outcome };
}

/**
 * Proposes or changes the send date of a scheduled publication (ticket
 * acceptance criterion: "date proposée par l'agent et modifiable"). Only
 * valid once send is authorized (`status === "scheduled"`); a missed date is
 * never cleared by this guard (plan decision 24: caught up, not abandoned)
 * — callers reschedule by calling this again with a later date.
 */
export function proposeScheduledDate(state: Pick<PublicationState, "status">, scheduledAt: Date): void {
  if (state.status !== "scheduled") {
    throw new InvalidPublicationTransitionError(`Cannot set a send date: publication is at status "${state.status}", expected "scheduled"`);
  }
  if (Number.isNaN(scheduledAt.getTime())) {
    throw new InvalidPublicationTransitionError("Cannot set a send date: invalid date");
  }
}

/**
 * A content change on a publication that has already cleared validation
 * (acceptance criterion: modifying an already-validated publication sends it
 * back to validation). In-progress approvals are reset too; outcomes are
 * immutable because a send may already have occurred.
 */
export function markContentChanged(state: PublicationState): PublicationState {
  if ((PUBLICATION_OUTCOMES as readonly string[]).includes(state.status)) {
    throw new InvalidPublicationTransitionError(`Cannot change content after outcome "${state.status}"`);
  }
  if (state.status === "draft" || (!isAlreadyValidated(state) && !Object.values(state.phaseApprovals).some(Boolean))) return state;
  const first = validationPhasesForType(state.type)[0];
  if (!first) throw new InvalidPublicationTransitionError(`Publication type "${state.type}" has no validation phases`);
  return { type: state.type, status: first, phaseApprovals: {} };
}

/**
 * Sends a publication back to retouche for the given phases only (acceptance
 * criterion: a return to retouche revalidates only the affected phases).
 * Phases not listed keep their approval, however far along the publication
 * already was; the status moves back to the earliest affected phase in the
 * type's order. Fulfillment outcomes are immutable: no implicit retry.
 */
export function requestRework(state: PublicationState, affectedPhases: readonly PublicationValidationPhase[]): PublicationState {
  if ((PUBLICATION_OUTCOMES as readonly string[]).includes(state.status)) {
    throw new InvalidPublicationTransitionError(`Cannot request rework after outcome "${state.status}"`);
  }
  if (affectedPhases.length === 0) {
    throw new InvalidPublicationTransitionError("Cannot request rework: no affected phase given");
  }
  for (const phase of affectedPhases) requirePhaseOfType(state.type, phase);

  const phaseApprovals: PublicationPhaseApprovals = { ...state.phaseApprovals };
  for (const phase of affectedPhases) phaseApprovals[phase] = false;

  const next = nextUnapprovedPhase({ type: state.type, phaseApprovals });
  return { ...state, phaseApprovals, status: next ?? "send_authorization" };
}
