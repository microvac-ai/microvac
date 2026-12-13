// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): monitor policy rules
// that upstream `issue-execution-policy.ts` calls through one hook each.

import {
  formatPrCiMonitorExternalRef,
  GITHUB_PR_CHECKS_MONITOR_KIND,
  isCanonicalPrCiMonitorExternalRef,
  parseGitHubPullRequestUrl,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";

/**
 * Normalize the `externalRef` of a `github_pr_checks` monitor to its canonical PR URL.
 * Returns `undefined` for other kinds, so the caller keeps its default (redaction).
 * Throws 422 when a PR CI monitor has no valid GitHub pull request URL.
 */
export function normalizePrCiMonitorExternalRef(
  kind: string | null | undefined,
  externalRef: string | null | undefined,
): string | undefined {
  if (kind !== GITHUB_PR_CHECKS_MONITOR_KIND) return undefined;
  const ref = parseGitHubPullRequestUrl(externalRef);
  if (!ref) {
    throw unprocessable(
      "A github_pr_checks monitor needs externalRef = https://github.com/<owner>/<repo>/pull/<number> (no query string)",
    );
  }
  return formatPrCiMonitorExternalRef(ref);
}

/**
 * The `mergeOnGreen` flag of a monitor (MON-1665): `true` only on a `github_pr_checks`
 * monitor, otherwise `null`. Throws 422 when `mergeOnGreen: true` is sent with another
 * kind, so an agent does not believe a non-PR monitor will merge anything.
 */
export function normalizePrCiMergeOnGreen(
  kind: string | null | undefined,
  mergeOnGreen: boolean | null | undefined,
): true | null {
  if (mergeOnGreen !== true) return null;
  if (kind !== GITHUB_PR_CHECKS_MONITOR_KIND) {
    throw unprocessable("monitor.mergeOnGreen only applies to kind github_pr_checks");
  }
  return true;
}

/**
 * A canonical GitHub PR URL carries no secret (no query, no credentials, fixed host),
 * so monitor projections may show it. Every other external ref stays redacted.
 */
export function isDisplayablePrCiMonitorExternalRef(value: string | null | undefined): value is string {
  return isCanonicalPrCiMonitorExternalRef(value);
}
