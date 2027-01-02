import type {
  ContentStageApprovals,
  ContentStageOutcome,
  ContentStagePublicationType,
  ContentStageStatus,
  PublicationStageId,
  PublicationVerdictDecision,
} from "@paperclipai/shared";
import { api } from "@microvac/ui";

// -----------------------------------------------------------------------------
// Publications API client (MON-2105, cutover to the ADR 0042 content-stage
// model, replacing the Publications V1 client). Mirrors
// server/src/microvac/publications/routes.ts / port.ts. `status`,
// `stageApprovals` and `version` are always server-derived: this client only
// ever sends `type`, `content`, `comment`, `scheduledAt` and `expectedVersion`.
//
// Moved into the plugin (MON-2241, suite of MON-1840): `api` now comes from
// the @microvac/ui facade (the page's own query client) instead of the
// host's `./client` module, which a plugin cannot import directly (ADR 0009).
// Renamed from `publications.ts` to `publications-api.ts` to avoid a
// case-collision with `Publications.tsx` on case-insensitive filesystems.
// -----------------------------------------------------------------------------

export interface Publication {
  id: string;
  companyId: string;
  type: ContentStagePublicationType;
  status: ContentStageStatus;
  stageApprovals: ContentStageApprovals;
  content: Record<string, unknown>;
  /** Send date, set atomically with planning the send (ADR 0042 `/plan`); modifiable after through `/schedule`. */
  scheduledAt: string | null;
  proposedAt: string | null;
  requestedScheduledAt: string | null;
  /** Verifiable proof link recorded with a "published" outcome; null while still "to_verify". */
  outcomeLink: string | null;
  version: number;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdByRunId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One row of the append-only verdict log (ADR 0042 "Verdicts", MON-2103): the page's record of what changed since the last comment. */
export interface PublicationVerdict {
  id: string;
  companyId: string;
  publicationId: string;
  stage: PublicationStageId;
  publicationVersion: number;
  decision: PublicationVerdictDecision;
  comment: string | null;
  contentSnapshot: Record<string, unknown>;
  actorType: "user" | "agent";
  actorUserId: string | null;
  actorAgentId: string | null;
  runId: string | null;
  createdAt: string;
}

export type PublicationItemResult<T> =
  | { ok: true; id: string; publication: T }
  | { ok: false; id: string; error: string; code: string };

export type BulkPublicationDecision = {
  id: string;
  expectedVersion: number;
  decision: PublicationVerdictDecision;
  comment?: string;
};

export interface CreatePublicationInput {
  type: ContentStagePublicationType;
  content?: Record<string, unknown>;
}

export const publicationsApi = {
  list: (companyId: string) => api.get<Publication[]>(`/companies/${companyId}/publications`),
  get: (companyId: string, id: string) => api.get<Publication>(`/companies/${companyId}/publications/${id}`),
  listVerdicts: (companyId: string, id: string) =>
    api.get<PublicationVerdict[]>(`/companies/${companyId}/publications/${id}/verdicts`),
  create: (companyId: string, input: CreatePublicationInput) =>
    api.post<Publication>(`/companies/${companyId}/publications`, input),
  bulkCreate: (companyId: string, items: CreatePublicationInput[]) =>
    api.post<{ results: PublicationItemResult<Publication>[] }>(`/companies/${companyId}/publications/bulk`, { items }),
  startValidation: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/start-validation`, { expectedVersion }),
  /** Approve the stage currently under review (ADR 0042). Comment optional. */
  approve: (companyId: string, id: string, expectedVersion: number, comment?: string) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/approve`, { expectedVersion, comment }),
  /** Send the stage currently under review back for rework. Server refuses a blank comment. */
  rework: (companyId: string, id: string, expectedVersion: number, comment: string) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/rework`, { expectedVersion, comment }),
  /** Refuse the content for good. Server refuses a blank comment. */
  reject: (companyId: string, id: string, expectedVersion: number, comment: string) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/reject`, { expectedVersion, comment }),
  /** Reopen a rejected content for a new round of production. Comment optional. */
  reopen: (companyId: string, id: string, expectedVersion: number, comment?: string) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/reopen`, { expectedVersion, comment }),
  updateContent: (companyId: string, id: string, expectedVersion: number, content: Record<string, unknown>) =>
    api.patch<Publication>(`/companies/${companyId}/publications/${id}/content`, { expectedVersion, content }),
  /** Plans the send: the one human action that authorizes sending and stores its date, atomically (ADR 0042). */
  plan: (companyId: string, id: string, expectedVersion: number, scheduledAt: string) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/plan`, { expectedVersion, scheduledAt }),
  cancel: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/cancel`, { expectedVersion }),
  restore: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/restore`, { expectedVersion }),
  recordOutcome: (companyId: string, id: string, expectedVersion: number, outcome: ContentStageOutcome, link?: string) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/record-outcome`, { expectedVersion, outcome, link }),
  bulkDecide: (companyId: string, decisions: BulkPublicationDecision[]) =>
    api.post<{ results: PublicationItemResult<Publication>[] }>(`/companies/${companyId}/publications/decisions`, { decisions }),
  /** Fil/calendrier (MON-1650): reschedules an already-planned send date; server rejects it off "scheduled". */
  schedule: (companyId: string, id: string, expectedVersion: number, scheduledAt: string) =>
    api.patch<Publication>(`/companies/${companyId}/publications/${id}/schedule`, { expectedVersion, scheduledAt }),
  /** Advance-request banner (MON-2211, slice B.2): accepts an agent's earlier date, reserved to a human actor. */
  acceptAdvance: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/accept-advance`, { expectedVersion }),
  /** Keeps the publication's current scheduled date, reserved to a human actor. */
  declineAdvance: (companyId: string, id: string, expectedVersion: number) =>
    api.post<Publication>(`/companies/${companyId}/publications/${id}/decline-advance`, { expectedVersion }),
};

/**
 * Best-effort media URL read from a publication's opaque `content`, under
 * the `media` key the server actually controls at submission (ADR 0042
 * stage field, `packages/shared/src/microvac/publication-content-stages.ts`).
 * `content.mediaUrl` was the V1 UI convention; the server ignores it, so an
 * image written there would be silently treated as absent.
 */
export function publicationMediaUrl(content: Record<string, unknown>): string | null {
  const value = content.media;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Plain text body read from a publication's opaque `content` (ADR 0042 convention: the `text` stage field). */
export function publicationText(content: Record<string, unknown>): string {
  const value = content.text;
  return typeof value === "string" ? value : "";
}

/** Storyboard panels read from a publication's opaque `content` (ADR 0042 convention: the `storyboard` stage field, `short_video`). */
export function publicationStoryboard(content: Record<string, unknown>): string[] {
  const value = content.storyboard;
  return Array.isArray(value) ? value.filter((panel): panel is string => typeof panel === "string") : [];
}

/**
 * Opaque grouping key an agent sets on related content so a human reviews
 * them together (ADR 0042 "Content lot" glossary entry, docs/microvac/GLOSSARY.md:
 * "Publications produced together and reviewed side by side, sharing one lot
 * key"). The server never interprets `content.lotKey`: it is free-form,
 * grouped here client-side (MON-2096).
 */
export function publicationLotKey(content: Record<string, unknown>): string | null {
  const value = content.lotKey;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Publications shown in the fil/calendrier (MON-1650, MON-1789): validated and dated, oldest date first. */
export function scheduledPublications(publications: readonly Publication[]): Publication[] {
  return publications
    .filter((item): item is Publication & { scheduledAt: string } => item.scheduledAt !== null)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
}

/**
 * "publiée" is only true once a verifiable link is on record (ticket
 * acceptance criterion); otherwise show "à vérifier" even if `status` already
 * reads "published" (defensive — `recordOutcome` should never allow that
 * combination, see packages/shared/src/microvac/publication-content-stages.ts).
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
