// @ts-check
// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): monitor policy rules
// that upstream `issue-execution-policy.ts` calls through one hook each.
//
// This file has no server dependency (no `../../errors.js`): each function
// returns a result object instead of throwing, so the caller (which stays in
// `server/src` and already imports the server's `unprocessable`) decides how
// to turn a rejection into an HTTP error. `instanceof HttpError` in
// `server/src/middleware/error-handler.ts` only recognizes the server's own
// `HttpError` class, so a thrown error from this package would not be
// recognized there.

import {
  formatPrCiMonitorExternalRef,
  GITHUB_PR_CHECKS_MONITOR_KIND,
  isCanonicalPrCiMonitorExternalRef,
  parseGitHubPullRequestUrl,
} from "@paperclipai/shared";

/** @typedef {{ ok: true, value: string | undefined } | { ok: false, message: string }} PrCiExternalRefResult */
/** @typedef {{ ok: true, value: true | null } | { ok: false, message: string }} PrCiMergeOnGreenResult */

/**
 * Normalize the `externalRef` of a `github_pr_checks` monitor to its canonical PR URL.
 * `value: undefined` for other kinds, so the caller keeps its default (redaction).
 * `ok: false` when a PR CI monitor has no valid GitHub pull request URL (422 upstream).
 * @param {string | null | undefined} kind
 * @param {string | null | undefined} externalRef
 * @returns {PrCiExternalRefResult}
 */
export function normalizePrCiMonitorExternalRef(kind, externalRef) {
  if (kind !== GITHUB_PR_CHECKS_MONITOR_KIND) return { ok: true, value: undefined };
  const ref = parseGitHubPullRequestUrl(externalRef);
  if (!ref) {
    return {
      ok: false,
      message: "A github_pr_checks monitor needs externalRef = https://github.com/<owner>/<repo>/pull/<number> (no query string)",
    };
  }
  return { ok: true, value: formatPrCiMonitorExternalRef(ref) };
}

/**
 * The `mergeOnGreen` flag of a monitor (MON-1665): `true` only on a `github_pr_checks`
 * monitor, otherwise `null`. `ok: false` when `mergeOnGreen: true` is sent with another
 * kind (422 upstream), so an agent does not believe a non-PR monitor will merge anything.
 * @param {string | null | undefined} kind
 * @param {boolean | null | undefined} mergeOnGreen
 * @returns {PrCiMergeOnGreenResult}
 */
export function normalizePrCiMergeOnGreen(kind, mergeOnGreen) {
  if (mergeOnGreen !== true) return { ok: true, value: null };
  if (kind !== GITHUB_PR_CHECKS_MONITOR_KIND) {
    return { ok: false, message: "monitor.mergeOnGreen only applies to kind github_pr_checks" };
  }
  return { ok: true, value: true };
}

/**
 * A canonical GitHub PR URL carries no secret (no query, no credentials, fixed host),
 * so monitor projections may show it. Every other external ref stays redacted.
 * @param {string | null | undefined} value
 * @returns {value is string}
 */
export function isDisplayablePrCiMonitorExternalRef(value) {
  return isCanonicalPrCiMonitorExternalRef(value);
}
