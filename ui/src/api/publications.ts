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

const VIDEO_EXTENSIONS = /\.(mp4|webm|mov|m4v)(\?.*)?$/i;

/** Whether a media URL should render as `<video>` rather than `<img>` (plan decision 26: inline preview). */
export function isVideoMediaUrl(url: string): boolean {
  return VIDEO_EXTENSIONS.test(url);
}
