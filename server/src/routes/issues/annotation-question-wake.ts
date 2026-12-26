import { isClosedIssueStatus } from "./issue-status.js";

/**
 * Returns the agent to wake when a person puts a question reaction on an
 * annotation comment, or null when nobody must wake.
 */
export function annotationQuestionWakeAgent(input: {
  issue: {
    status: string;
    assigneeAgentId: string | null;
    conversationAgentId: string | null;
    conversationUserId: string | null;
  };
  actor: { actorType: string; actorId: string };
  reaction: string;
  present: boolean;
  result: { firstAdd: boolean; questionWakeSuppressed?: boolean; questionWakeAgentId?: string | null };
}): string | null {
  const { issue, actor, result } = input;
  const isNewQuestion = input.present && result.firstAdd && input.reaction === "question";
  if (!isNewQuestion || result.questionWakeSuppressed || actor.actorType !== "user") return null;
  if (isClosedIssueStatus(issue.status)) return null;
  // In an agent chat, only the person who owns the chat can wake the agent.
  if (issue.conversationAgentId && issue.conversationUserId !== actor.actorId) return null;
  return result.questionWakeAgentId ?? issue.assigneeAgentId;
}
