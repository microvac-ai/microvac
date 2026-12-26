import { issueThreadInteractionService } from "../../services/index.js";
import type { IssueDocumentRouteDeps, IssueRow } from "./document-route-deps.js";
import { type RouteActor as Actor, logIssueActivity as writeIssueActivity } from "./issue-activity.js";
import { summarizeIssueReferenceActivityDetails, summarizeIssueRelationForActivity } from "./reference-activity.js";

type RemappedAnnotations = Awaited<
  ReturnType<IssueDocumentRouteDeps["documentAnnotationsSvc"]["remapOpenThreadsForDocument"]>
>;
type RevisedDocument = {
  id: string;
  key: string;
  body: string;
  latestRevisionId: string | null;
  latestRevisionNumber: number;
};

/** The effects that follow a write to a document or to an annotation. */
export function issueDocumentEffects(deps: IssueDocumentRouteDeps) {
  const { db } = deps;

  const logIssueActivity = (issue: IssueRow, actor: Actor, action: string, details: Record<string, unknown>) =>
    writeIssueActivity(db, issue, actor, action, details);

  /**
   * Call it before the write. Call the returned function after the write to get
   * the activity details of the references that the write added or removed.
   */
  async function trackReferences(issueId: string) {
    const before = await deps.issueReferencesSvc.listIssueReferenceSummary(issueId);
    return async () => {
      const after = await deps.issueReferencesSvc.listIssueReferenceSummary(issueId);
      const diff = deps.issueReferencesSvc.diffIssueReferenceSummary(before, after);
      return summarizeIssueReferenceActivityDetails({
        addedReferencedIssues: diff.addedReferencedIssues.map(summarizeIssueRelationForActivity),
        removedReferencedIssues: diff.removedReferencedIssues.map(summarizeIssueRelationForActivity),
        currentReferencedIssues: diff.currentReferencedIssues.map(summarizeIssueRelationForActivity),
      });
    };
  }

  function remapAnnotations(issue: IssueRow, document: RevisedDocument) {
    return deps.documentAnnotationsSvc.remapOpenThreadsForDocument({
      issueId: issue.id,
      key: document.key,
      documentId: document.id,
      nextRevisionId: document.latestRevisionId,
      nextRevisionNumber: document.latestRevisionNumber,
      nextBody: document.body,
    });
  }

  async function logRemappedAnnotations(
    issue: IssueRow,
    actor: Actor,
    document: RevisedDocument,
    remapped: RemappedAnnotations,
  ) {
    for (const { thread, snapshot } of remapped) {
      await logIssueActivity(issue, actor, "issue.document_annotation_remapped", {
        key: document.key,
        documentId: document.id,
        threadId: thread.id,
        revisionNumber: document.latestRevisionNumber,
        anchorState: thread.anchorState,
        anchorConfidence: thread.anchorConfidence,
        snapshotId: snapshot.id,
      });
    }
  }

  /** A confirmation that was asked for an older revision is no longer valid. */
  async function expireStaleConfirmations(
    issue: IssueRow,
    actor: Actor,
    source: string,
    document: { id: string; key: string; latestRevisionId: string | null; latestRevisionNumber: number | null },
  ) {
    const interactions = await issueThreadInteractionService(db).expireStaleRequestConfirmationsForIssueDocument(
      issue,
      {
        id: document.id,
        key: document.key,
        latestRevisionId: document.latestRevisionId,
        latestRevisionNumber: document.latestRevisionNumber,
      },
      { agentId: actor.agentId, userId: actor.actorType === "user" ? actor.actorId : null },
    );
    await deps.logExpiredRequestConfirmations({ issue, interactions, actor, source });
    await deps.queueExpiredInteractionReviewPathRecovery({ issue, interactions, actor, source });
  }

  async function revalidateRecovery(issue: IssueRow, actor: Actor) {
    await deps.revalidateActiveSourceRecoveryAfterCommittedWrite({
      issue,
      trigger: "document",
      actor,
      documentChanged: true,
    });
  }

  return {
    logIssueActivity,
    trackReferences,
    remapAnnotations,
    logRemappedAnnotations,
    expireStaleConfirmations,
    revalidateRecovery,
  };
}
