import { PUBLICATION_DUE_ORIGIN_KIND } from "@paperclipai/shared";
import type { Publication } from "./port.js";

/**
 * Pure builder for the issue that performs the real wake of the agent who
 * authored a "scheduled" Publications V1 publication once its `scheduledAt`
 * is reached (MON-1788, acceptance criterion: "un réveil réel — pas une
 * simple notification silencieuse — est déclenché").
 *
 * This does not read or write anything: the caller is responsible for (a)
 * sourcing due publications from `publicationsService(db).listDue`, the
 * single source of truth for "due" (no second storage of due publications,
 * per the ticket), and (b) inserting the returned values with
 * `onConflictDoNothing` against `issues_active_publication_due_wake_uq`
 * (companyId, originKind='publication_due', originId=publication.id, while
 * the issue is not done/cancelled/hidden) so a publication already being
 * worked never gets a second wake issue, and a missed scan is always caught
 * up by the next one without ever abandoning or duplicating the wake.
 *
 * Returns `null` when the publication has no author agent to wake
 * (`createdByAgentId` is null): there is nobody to assign a real wake issue
 * to, and the caller should record/skip this case rather than invent an
 * assignee.
 */
export function buildPublicationDueWakeIssue(publication: Publication): {
  companyId: string;
  title: string;
  description: string;
  status: "todo";
  assigneeAgentId: string;
  originKind: typeof PUBLICATION_DUE_ORIGIN_KIND;
  originId: string;
} | null {
  if (publication.type === "linkedin_text" || publication.type === "linkedin_text_media") return null;
  if (!publication.createdByAgentId) return null;
  if (publication.status !== "scheduled") return null;
  if (!publication.scheduledAt) return null;
  return {
    companyId: publication.companyId,
    title: `Publication ${publication.type} — échéance atteinte`,
    description: [
      `La publication ${publication.id} (type "${publication.type}") a atteint sa date programmée`,
      `(${publication.scheduledAt.toISOString()}).`,
      "",
      `Relis-la via GET /companies/${publication.companyId}/publications/due pour confirmer qu'elle est`,
      "toujours due, puis exécute l'envoi ou enregistre un outcome (to_verify/failed) sans renvoi",
      "automatique si l'envoi échoue ou reste incertain.",
    ].join("\n"),
    status: "todo",
    assigneeAgentId: publication.createdByAgentId,
    originKind: PUBLICATION_DUE_ORIGIN_KIND,
    originId: publication.id,
  };
}
