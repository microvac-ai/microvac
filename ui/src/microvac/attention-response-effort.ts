import { attentionCardType, type AttentionItem } from "@paperclipai/shared";

export const ATTENTION_RESPONSE_EFFORTS = ["quick", "medium", "deep", "unknown"] as const;
export type AttentionResponseEffort = (typeof ATTENTION_RESPONSE_EFFORTS)[number];

export function attentionResponseEffort(item: Pick<AttentionItem, "sourceKind" | "subject" | "detail">): AttentionResponseEffort {
  if (!["issue_thread_interaction", "decision", "approval", "join_request", "review", "blocker_attention", "failed_run", "agent_error_alert", "budget_alert", "recovery_action"].includes(item.sourceKind)) return "unknown";
  const type = attentionCardType(item);
  switch (type) {
    case "confirm":
    case "join_request": return "quick";
    case "tool_access": return item.subject.metadata?.requestKind === "secret" ? "medium" : "quick";
    case "answer_questions": {
      const count = item.detail?.kind === "questions" ? item.detail.questionCount : undefined;
      if (typeof count !== "number" || !Number.isInteger(count) || count <= 0) return "unknown";
      return count === 1 ? "quick" : count < 5 ? "medium" : "deep";
    }
    case "review_items": {
      const count = item.detail?.kind === "item_verdicts" ? item.detail.itemCount : undefined;
      if (typeof count !== "number" || !Number.isInteger(count) || count <= 0) return "unknown";
      return count < 4 ? "medium" : "deep";
    }
    case "make_choice":
    case "suggested_tasks":
    case "board_approval":
    case "connect_service":
    case "budget_stop": return "medium";
    case "review_plan":
    case "review_deliverable":
    case "review_task":
    case "blocked_task":
    case "failed_run":
    case "recovery": return "deep";
  }
}
