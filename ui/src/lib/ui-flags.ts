/**
 * Product UI feature flags.
 *
 * These are compile-time constants that gate presentation-only surfaces. They
 * deliberately do NOT touch the data model, API, validation, or filter DSL — a
 * gated feature stays fully functional at the data layer and can be revived by
 * flipping the flag back to `true`.
 */

/**
 * Controls whether task/issue **priority** indicators and controls are shown in
 * the product UI.
 *
 * Upstream Paperclip sets this to `false` (PAP-411, "remove task priority level
 * from the UI"). Microvac turns it back on (MON-1619): the board chooses a
 * priority when creating a task, sees it in the detail, lists, Kanban and
 * filters, and agents already take higher-priority runs first. The data model,
 * API params, Zod validation (default `"medium"`) and filter DSL never changed.
 *
 * Typed as `boolean` (not the literal `false`) on purpose: this keeps
 * TypeScript and lint from flagging the gated branches as unreachable/dead code.
 */
export const SHOW_TASK_PRIORITY_UI: boolean = true;
