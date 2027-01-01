import type { AddCommentRouteDeps } from "./comment-add-deps.js";
import { summarizeIssueReferenceActivityDetails, summarizeIssueRelationForActivity } from "./reference-activity.js";

export type ReferenceDiff = ReturnType<AddCommentRouteDeps["issueReferencesSvc"]["diffIssueReferenceSummary"]>;
export type ReferenceSummary = Awaited<
  ReturnType<AddCommentRouteDeps["issueReferencesSvc"]["listIssueReferenceSummary"]>
>;

export function referenceDiffDetails(diff: ReferenceDiff) {
  return summarizeIssueReferenceActivityDetails({
    addedReferencedIssues: diff.addedReferencedIssues.map(summarizeIssueRelationForActivity),
    removedReferencedIssues: diff.removedReferencedIssues.map(summarizeIssueRelationForActivity),
    currentReferencedIssues: diff.currentReferencedIssues.map(summarizeIssueRelationForActivity),
  });
}
