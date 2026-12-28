export type ActivityIssueRelationSummary = {
  id: string;
  identifier: string | null;
  title: string;
};

export function summarizeIssueRelationForActivity(relation: {
  id: string;
  identifier: string | null;
  title: string;
}): ActivityIssueRelationSummary {
  return {
    id: relation.id,
    identifier: relation.identifier,
    title: relation.title,
  };
}

export function summarizeIssueReferenceActivityDetails(
  input:
    | {
        addedReferencedIssues: ActivityIssueRelationSummary[];
        removedReferencedIssues: ActivityIssueRelationSummary[];
        currentReferencedIssues: ActivityIssueRelationSummary[];
      }
    | null
    | undefined,
) {
  if (!input) return {};
  return {
    ...(input.addedReferencedIssues.length > 0
      ? { addedReferencedIssues: input.addedReferencedIssues }
      : {}),
    ...(input.removedReferencedIssues.length > 0
      ? { removedReferencedIssues: input.removedReferencedIssues }
      : {}),
    ...(input.currentReferencedIssues.length > 0
      ? { currentReferencedIssues: input.currentReferencedIssues }
      : {}),
  };
}
