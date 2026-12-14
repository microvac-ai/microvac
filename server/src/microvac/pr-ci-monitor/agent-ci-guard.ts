// Microvac (MON-1568): an agent never watches CI by waking itself. A CI or pull
// request wait goes through a script monitor (`github_pr_checks` for a PR,
// `github_workflow_run` for an Actions run): the server reads GitHub and wakes
// the agent only on a final result. An `external_service` monitor that names CI
// would start a full run at each check only to read a status, so it is refused.
// See docs/microvac/pr-ci-monitor.md. The global policy `ci-script-monitor`
// turns this guard off and on (docs/microvac/global-policies.md).

import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID } from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { isGlobalPolicyEnabled } from "../global-policies/store.js";

const CI_WAIT_PATTERNS: readonly RegExp[] = [
  /\bCI\b/,
  /\bgithub[\s_-]*(ci|actions?|checks?)\b/i,
  /\bgh\s+(pr|run)\s+(view|checks|watch|list)\b/i,
  /\bstatusCheckRollup\b/i,
  /\bpr\s+checks\b/i,
  /\bchecks?\s+(de\s+la\s+|of\s+the\s+)?(pr|pull\s+request)\b/i,
  /\bworkflow\s+(run|rc|release|ci)\b/i,
  /github\.com\/[^/\s]+\/[^/\s]+\/actions\/runs\/\d+/i,
];

export const AGENT_CI_MONITOR_REFUSAL =
  "An agent never watches CI itself. For a pull request, use the script monitor kind github_pr_checks "
  + "(`microvac issue monitor-pr <issueId> --pr <url>`); for a GitHub Actions run, use kind github_workflow_run "
  + "(`microvac issue monitor-probe <issueId> --kind github_workflow_run --run <url>`). The server reads GitHub "
  + "and wakes you only on a final result. An external_service monitor that names CI is refused (MON-1568).";

type MonitorLike = {
  kind?: unknown;
  serviceName?: unknown;
  notes?: unknown;
  externalRef?: unknown;
};

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** True when a generic (`external_service`) monitor describes a CI or pull request check. */
export function isGenericCiWaitMonitor(monitor: MonitorLike | null | undefined): boolean {
  if (!monitor || typeof monitor !== "object") return false;
  const kind = monitor.kind;
  if (kind != null && kind !== "external_service") return false;
  const haystack = [monitor.serviceName, monitor.notes, monitor.externalRef].map(text).join("\n");
  return CI_WAIT_PATTERNS.some((pattern) => pattern.test(haystack));
}

/**
 * Throws 422 when an agent schedules a generic monitor to watch CI. A board user
 * keeps the choice; script monitor kinds are never refused here. The guard is
 * the server side of the global policy "CI watched by a script": it applies only
 * while that policy is on (the default). Callers pass no state, so the five
 * monitor write paths read the same switch.
 */
export function assertAgentCiWaitUsesScriptMonitor(
  actor: { type?: string | null } | null | undefined,
  monitor: unknown,
  policyEnabled: boolean = isGlobalPolicyEnabled(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID),
): void {
  if (!policyEnabled || actor?.type !== "agent") return;
  if (isGenericCiWaitMonitor(monitor as MonitorLike | null | undefined)) {
    throw unprocessable(AGENT_CI_MONITOR_REFUSAL);
  }
}
