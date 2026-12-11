/**
 * Block reasons: why an open issue cannot progress. Computed by the server
 * from data it already stores (never a stored status) and registered by
 * Cordis plugins in an open registry. Microvac ships three defaults.
 */

export const BLOCK_REASON_AWAITING_HUMAN_ANSWER = "awaiting_human_answer" as const;
export const BLOCK_REASON_AGENT_FAILED = "agent_failed" as const;
export const BLOCK_REASON_BLOCKED_BY_CHILD = "blocked_by_child" as const;
/** ADR 0030: a task blocked by a task of a manually paused or snoozed project. */
export const BLOCK_REASON_BLOCKED_BY_PAUSED_PROJECT = "blocked_by_paused_project" as const;

/** The block reasons Microvac registers by default, highest priority first. */
export const DEFAULT_BLOCK_REASON_IDS = [
  BLOCK_REASON_AWAITING_HUMAN_ANSWER,
  BLOCK_REASON_AGENT_FAILED,
  BLOCK_REASON_BLOCKED_BY_CHILD,
  BLOCK_REASON_BLOCKED_BY_PAUSED_PROJECT,
] as const;

/** Query parameter of the issue list that keeps only issues with one of the given block reasons (csv). */
export const BLOCK_REASON_QUERY_PARAM = "blockReason" as const;

/** A block reason id: lowercase letters, digits, `_`, `-`, `.` and `:` (plugins may namespace theirs). */
export const BLOCK_REASON_ID_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,79}$/;

/**
 * `blockReason` value matching every registered reason, plugin ones included:
 * a page that lists blocked tasks does not have to know which plugins run.
 */
export const BLOCK_REASON_ANY = "*" as const;

/** What a block reason points at, when it is about another issue or a pending request. */
export interface IssueBlockReasonDetail {
  /** The issue that needs action (for `blocked_by_child`, the descendant where the cause sits). */
  issueId?: string;
  identifier?: string | null;
  title?: string | null;
  /** For a reason inherited from a descendant: the reason found on that descendant. */
  reasonId?: string;
  /** Short free text, e.g. the title of the pending question. */
  text?: string | null;
  /** For `awaiting_human_answer`: the oldest pending interaction a human must answer (kept when inherited). */
  interactionId?: string;
  /** For `blocked_by_paused_project`: the paused project and, for a snooze, when it resumes (ISO date). */
  projectId?: string;
  projectName?: string;
  resumeAt?: string | null;
}

/** One block reason of an issue, as returned by the API. */
export interface IssueBlockReason {
  id: string;
  /** English label from the registry; the UI may translate known ids. */
  label: string;
  /** Lower comes first. */
  priority: number;
  detail?: IssueBlockReasonDetail | null;
}

/** Parses the `blockReason` query value (ids, or `*` for any registered reason); returns null when an id is malformed. */
export function parseBlockReasonQuery(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  const ids = [...new Set(value.split(",").map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > 20 || ids.some((id) => id !== BLOCK_REASON_ANY && !BLOCK_REASON_ID_PATTERN.test(id))) return null;
  return ids;
}
