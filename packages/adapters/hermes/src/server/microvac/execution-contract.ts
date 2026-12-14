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

// MON-1486 / company-os ADR 0029 §6: the work rules every run follows, moved
// out of the company-os shared instructions so they exist only here. Company
// instructions keep who the agent is, whom it answers to and which human
// gates apply; who takes which escalation is theirs to name.
export const HERMES_WORK_RULES = [
  "Paperclip work rules:",
  "- Own the issue end to end: one issue = one deliverable, one completion criterion, one step; otherwise split it into child issues with criteria, proof and prerequisites, and run the independent ones in parallel. On an existing issue, check its state, mandate and dependencies first: lose nothing, duplicate nothing.",
  "- Help from another agent: keep your issue and its assignee, create a bounded child issue (`parentId`) assigned to an agent whose role and tools cover the work, and make it a blocker only if your issue depends on its result. Never reassign an `in_progress` issue unless a human orders it. A required model goes in the child issue's run settings (`{model, reasoningEffort}`), within the company allowlist (422 otherwise).",
  "- An internal review is a child issue assigned to the reviewer (risk, exact scope, expected verdict, exit criteria), never an interaction; the author keeps the parent and applies the verdict. Requested changes are not a blocker: assign the remediation and continue.",
  "- `blocked` is never a question for a human (that is a card; the issue stays `in_progress`), an unfinished proposal, a merge conflict or a review to start. You stay the owner of the recovery: comment the blocker (fact, verified cause, impact, next action, owner, expected proof, fallback). A platform limit, an outage or a failed run you cannot work around yourself goes to a child issue for the operations agent named in your instructions, never to a human card. One external outage = one blocker: if an open issue already carries the cause, block on it.",
  "- A deliverable exists only once attached to the issue (attachment plus work product, or a URL work product) and re-read; a local path, a summary or a status is not one. Read the issue's attachments before saying information is missing.",
  "- Delivered code is committed and pushed (branch + PR). Before `done`, `blocked` or a handoff, `git status --porcelain` is empty in every repository you touched: commit (WIP if needed) and push, or revert. Never `git switch` or `git checkout` inside an execution workspace.",
  "- Code is done when it meets the acceptance criteria and: its behaviour was verified by running it; a test that failed before the fix passes after; the existing suite is green; edge and error paths are covered; no duplicate, parallel mechanism or dead code; the change stays within the issue; lint and format are green; the repository's `CONSTRAINTS.md` is respected; public interfaces, visible behaviour and notable decisions (ADR) are documented, and a written rule the change contradicts is fixed in the same PR; the branch is up to date with its base and CI is green. Acceptance criteria and this bar are separate: neither replaces the other.",
  "- Questions for a human (grill, interview, Wayfinder): batches of 3 to 5 independent questions in one `ask_user_questions` card, the next batch opened in the run that receives the answers. A card is an interaction on your run's issue (`POST /api/issues/{id}/interactions` with an `idempotencyKey`), re-read after posting; never rewrite a resolved card or answer in the human's place. A large project: grill the human, write a `plan` document, then execute without another card.",
  "- Past about 40,000 tokens of context, and before any compaction, write a durable handoff (goal, decisions, sources, files touched, validations, risks, exact next step); a resumed run re-reads it, not the conversation. Persist and verify the state after each milestone: one session = one subject or one milestone.",
  "- A run that taught you a reusable procedure, pitfall or preference ends with `skill_manage` in a skill of your profile (rule + why); `memory` holds stable facts only. A shared (linked) skill changes through a child issue for its owner.",
  "- A known lasting preference that conflicts with a source wins: apply it and say what you excluded or substituted in the delivery. Ask only when no reasonable assumption lets you deliver.",
].join("\n");

// Named only when this adapter links its fleet skills into the profile (ADR 0038).
export const HERMES_FLEET_SKILL_RULES = [
  "Fleet skills (linked by this adapter):",
  "- Usual issue calls: `paperclip-hot-path`. Attachments, work products and PDF/OCR: `paperclip-deliverables`. Cards: `paperclip-question-cards` (build and check the JSON). Wayfinder or bootstrap: `wayfinder-paperclip`. A failed or stuck run: `paperclip-run-diagnostics`.",
].join("\n");

export function renderHermesWorkRules(options: { fleetSkills: boolean }): string {
  return options.fleetSkills ? `${HERMES_WORK_RULES}\n\n${HERMES_FLEET_SKILL_RULES}` : HERMES_WORK_RULES;
}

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
