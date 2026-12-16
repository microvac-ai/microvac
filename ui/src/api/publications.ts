import type {
  PublicationOutcome,
  PublicationPhaseApprovals,
  PublicationStatus,
  PublicationType,
  PublicationValidationPhase,
} from "@paperclipai/shared";
import { api } from "./client";

// -----------------------------------------------------------------------------
// Publications V1 API client (MON-1718, plan of MON-1545). Mirrors
// server/src/routes/publications.ts / server/src/services/publications.ts.
// `status`, `phaseApprovals` and `version` are always server-derived: this
// client only ever sends `type`, `content` and `expectedVersion`.
// -----------------------------------------------------------------------------

export interface Publication {
  id: string;
  companyId: string;
  type: PublicationType;
  status: PublicationStatus;
  phaseApprovals: PublicationPhaseApprovals;
  content: Record<string, unknown>;
  /** Send date proposed by the agent, modifiable by the user (MON-1650). Set once send is authorized. */
  scheduledAt: string | null;
  /** Verifiable proof link recorded with a "published" outcome (MON-1650); null while still "to_verify". */
  outcomeLink: string | null;
  version: number;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdByRunId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PublicationItemResult<T> =
  | { ok: true; id: string; publication: T }
  | { ok: false; id: string; error: string; code: string };

export type BulkPublicationDecision =
  | { id: string; expectedVersion: number; decision: "approve"; phase: PublicationValidationPhase }
  | { id: string; expectedVersion: number; decision: "rework"; affectedPhases: PublicationValidationPhase[] };

export interface CreatePublicationInput {
  type: PublicationType;
  content?: Record<string, unknown>;
}

export const publicationsApi = {
  list: (companyId: string) => api.get<Publication[]>(`/companies/${companyId}/publications`),
  get: (companyId: string, id: string) => api.get<Publication>(`/companies/${companyId}/publications/${id}`),
  create: (companyId: string, input: CreatePublicationInput) =>
    api.post<Publication>(`/companies/${companyId}/publications`, input),
  bulkCreate: (companyId: string, items: CreatePublicationInput[]) =>
    api.post<{ results: PublicationItemResult<Publication>[] }>(`/companies/${companyId}/publications/bulk`, { items }),
  startValidation: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/start-validation`, { expectedVersion }),
  approvePhase: (companyId: string, id: string, expectedVersion: number, phase: PublicationValidationPhase) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/approve-phase`, { expectedVersion, phase }),
  requestRework: (
    companyId: string,
    id: string,
    expectedVersion: number,
    affectedPhases: PublicationValidationPhase[],
  ) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/request-rework`, { expectedVersion, affectedPhases }),
  updateContent: (companyId: string, id: string, expectedVersion: number, content: Record<string, unknown>) =>
    api.patch<Publication>(`/companies/${companyId}/publications/${id}/content`, { expectedVersion, content }),
  authorizeSend: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/authorize-send`, { expectedVersion }),
  recordOutcome: (companyId: string, id: string, expectedVersion: number, outcome: PublicationOutcome) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/record-outcome`, { expectedVersion, outcome }),
  bulkDecide: (companyId: string, decisions: BulkPublicationDecision[]) =>
    api.post<{ results: PublicationItemResult<Publication>[] }>(`/companies/${companyId}/publications/decisions`, { decisions }),
  /** Fil/calendrier (MON-1650): proposes or changes the send date; server rejects it off "scheduled". */
  schedule: (companyId: string, id: string, expectedVersion: number, scheduledAt: string) =>
    api.patch<Publication>(`/companies/${companyId}/publications/${id}/schedule`, { expectedVersion, scheduledAt }),
};

/** Best-effort media URL read from a publication's opaque `content` (UI convention: `content.mediaUrl`). */
export function publicationMediaUrl(content: Record<string, unknown>): string | null {
  const value = content.mediaUrl;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Plain text body read from a publication's opaque `content` (UI convention: `content.text`). */
export function publicationText(content: Record<string, unknown>): string {
  const value = content.text;
  return typeof value === "string" ? value : "";
}

/** Publications shown in the fil/calendrier (MON-1789): validated and dated, oldest date first. */
export function scheduledPublications(publications: readonly Publication[]): Publication[] {
  return publications
    .filter((item): item is Publication & { scheduledAt: string } => item.scheduledAt !== null)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
}

/**
 * "publiée" is only true once a verifiable link is on record (ticket
 * acceptance criterion); otherwise show "à vérifier" even if `status` already
 * reads "published" (defensive — `recordOutcome` should never allow that
 * combination, see packages/shared/src/microvac/publications.ts).
 */
export function isPublicationProvenPublished(publication: Pick<Publication, "status" | "outcomeLink">): boolean {
  return publication.status === "published" && !!publication.outcomeLink;
}

/** A scheduled send date that has passed with no outcome recorded yet (ticket: caught up, not hidden or abandoned). */
export function isMissedSchedule(publication: Pick<Publication, "status" | "scheduledAt">, now: Date = new Date()): boolean {
  return publication.status === "scheduled" && publication.scheduledAt !== null && new Date(publication.scheduledAt).getTime() < now.getTime();
}

const VIDEO_EXTENSIONS = /\.(mp4|webm|mov|m4v)(\?.*)?$/i;

/** Whether a media URL should render as `<video>` rather than `<img>` (plan decision 26: inline preview). */
export function isVideoMediaUrl(url: string): boolean {
  return VIDEO_EXTENSIONS.test(url);
}
