// Microvac (MON-1486): the Paperclip execution rules for Hermes agents live
// here, once. The base contract rides the ephemeral system overlay (re-applied
// on every API call, survives Hermes compaction, never duplicated by resumed
// wakes); rules that only matter for one wake reason ride that wake's prompt.
// Company instruction bundles keep identity, authority, gates and style only.

export const HERMES_EXECUTION_CONTRACT = [
  "Paperclip execution contract:",
  "- End every run with the issue, re-read in the API's JSON response, in one valid state:",
  "  `done`: a reviewable artifact attached to the issue and an \"acceptance criterion → proof\" table, one row per criterion or request; a row without proof, or no artifact, keeps the issue open with a real continuation.",
  "  `blocked`: only with `blockedByIssueIds` naming a real, assigned blocking issue (create the child issue if needed).",
  "  `in_review`: a pending `request_confirmation` or `request_item_verdicts`, a linked approval or a typed reviewer (a real verdict on a deliverable).",
  "  `in_progress`: a live run, a queued continuation, a monitor on an external fact, or a pending `ask_user_questions` card; intake, grill and planning questions stay `in_progress`.",
  "- Never end on a prose \"waiting for X\" (`deliberate_wait_without_target`: two follow-ups, then blocked). `in_progress` with your `executionRunId` authorizes your run.",
  "- CI is watched by a script monitor, never by you: for a pull request run `microvac issue monitor-pr <issueId> --pr <url>` (kind `github_pr_checks`); for a GitHub Actions run use kind `github_workflow_run`. Keep the issue `in_progress` or `in_review` and end the run; the server reads GitHub and wakes you only on a final result. An `external_service` monitor that names CI is refused (422). Other external waits: a one-shot `executionPolicy.monitor` (`http_content_match`, or `external_service` at least 60 minutes out), read back on the issue. Never poll.",
].join("\n");

const RECOVERY_WAKE_REASONS = new Set([
  "issue_disposition_repair",
  "issue_recovery_action_restored",
  "deliberate_wait_without_target",
]);

const RECOVERY_WAKE_RULE =
  "Recovery wake: stay the owner, resume, and leave the issue in a valid state. Never resolve the recovery on your own task (`recovery:resolve`), send it back to `todo` for yourself, call it out of scope, or reassign it unasked. If the API refuses, find the cause and a valid path; otherwise record a proven technical blocker.";

const MONITOR_DUE_RULE =
  "Monitor wake: the one-shot monitor fired and is now cleared. A script monitor wake (`prCi` or `probe` in the context) already carries the result: act on it without reading CI yourself; on `pending`, re-arm the same script monitor. For any other monitor, check the external fact first; re-arm a monitor explicitly only if another check is needed.";

export function renderWakeExecutionRules(wakeReason: string | null | undefined): string {
  const reason = typeof wakeReason === "string" ? wakeReason : "";
  const rules = [
    RECOVERY_WAKE_REASONS.has(reason) ? RECOVERY_WAKE_RULE : "",
    reason === "issue_monitor_due" ? MONITOR_DUE_RULE : "",
  ].filter(Boolean);
  return rules.length > 0 ? ["## Wake-specific execution rules", ...rules].join("\n") : "";
}
