/**
 * The task fields the Blocked page reads, as the board API returns them
 * (`Issue` in `@paperclipai/shared`, copied so the plugin depends on Microvac
 * UI only).
 */

export interface BlockReasonDetail {
  issueId?: string;
  identifier?: string | null;
  title?: string | null;
  reasonId?: string;
  text?: string | null;
  /** `blocked_by_paused_project` (ADR 0030). */
  projectName?: string;
  resumeAt?: string | null;
}

export interface BlockReason {
  id: string;
  label: string;
  priority: number;
  detail?: BlockReasonDetail | null;
}

export interface TaskSummary {
  id: string;
  identifier: string | null;
  title: string;
}

/**
 * Whether a blocked task's own blockers are active work (`covered`) or not
 * (`none`, `stalled`, `needs_attention`); the upstream signal the blue
 * `in_queue` status glyph uses (`ui/src/lib/task-status-presentation.ts`).
 */
export type BlockerAttentionState = "none" | "covered" | "stalled" | "needs_attention";

export interface BlockerAttentionIssueSummary {
  id: string;
  identifier?: string | null;
  title?: string | null;
}

export interface BlockerAttention {
  state: BlockerAttentionState;
  /** The blocker that still needs action, when the chain is not covered. */
  terminalBlocker?: BlockerAttentionIssueSummary | null;
}

export interface BlockedTask extends TaskSummary {
  status: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  updatedAt: string;
  blockReason?: BlockReason | null;
  blockedBy?: TaskSummary[];
  blockerAttention?: BlockerAttention | null;
  interruption?: { observedRunId?: string | null; retryAction?: string | null } | null;
  executionBlocker?: { runId?: string | null } | null;
}

export interface AssigneeValue {
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}
