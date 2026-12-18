// @ts-check

const CI_WAIT_PATTERNS = [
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

/** @param {unknown} value */
function text(value) {
  return typeof value === "string" ? value : "";
}

/** @param {unknown} monitor */
export function isGenericCiWaitMonitor(monitor) {
  if (!monitor || typeof monitor !== "object") return false;
  const value = /** @type {{kind?: unknown, serviceName?: unknown, notes?: unknown, externalRef?: unknown}} */ (monitor);
  if (value.kind != null && value.kind !== "external_service") return false;
  const haystack = [value.serviceName, value.notes, value.externalRef].map(text).join("\n");
  return CI_WAIT_PATTERNS.some((pattern) => pattern.test(haystack));
}

/**
 * @param {{ type?: string | null } | null | undefined} actor
 * @param {unknown} monitor
 * @param {boolean} policyEnabled
 */
export function shouldRefuseAgentCiWait(actor, monitor, policyEnabled) {
  return policyEnabled && actor?.type === "agent" && isGenericCiWaitMonitor(monitor);
}
