// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): decide what a due
// `github_pr_checks` monitor does. Pure apart from the injected credential
// resolver and fetch, so the reschedule-or-wake rule is unit-tested.

import {
  parseGitHubPullRequestUrl,
  PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS,
} from "@paperclipai/shared";
import { fetchPullRequestCi, type PrCiFetch, type PrCiStatus } from "./github.js";

export type PrCiCredentialSource = "company_secret" | "managed_connection" | "server_env";
export type PrCiCredential = { token: string; source: PrCiCredentialSource };
export type PrCiCredentialResolver = () => Promise<PrCiCredential | null>;

export type PrCiUncheckedReason =
  | "invalid_pr_url"
  | "no_credential"
  | "company_token_required"
  | "github_not_found"
  | "github_unauthorized"
  | "github_rate_limited"
  | "github_error"
  | "github_unreachable";

/** Wake context added to the wake payload and run context as `prCi`. */
export interface PrCiWakeContext {
  status: PrCiStatus | "unchecked";
  prUrl: string | null;
  headSha: string | null;
  failingChecks: string[];
  pendingChecks: string[];
  attempt: number;
  maxAttempts: number;
  checkedAt: string;
  credentialSource: PrCiCredentialSource | null;
  /** Why the wake happened without a final CI result. */
  reason: PrCiUncheckedReason | "attempts_exhausted" | "timeout" | "manual_check" | null;
  summary: string;
}

export type PrCiMonitorDecision =
  | { action: "reschedule"; nextCheckAt: Date; context: PrCiWakeContext }
  | { action: "wake"; context: PrCiWakeContext };

const TRANSIENT_REASONS = new Set<PrCiUncheckedReason>(["github_rate_limited", "github_error", "github_unreachable"]);
const LIST_LIMIT = 20;

function list(names: readonly string[]) {
  const shown = names.slice(0, LIST_LIMIT).join(", ");
  return names.length > LIST_LIMIT ? `${shown} (+${names.length - LIST_LIMIT} more)` : shown;
}

function shortSha(sha: string | null) {
  return sha ? ` (head ${sha.slice(0, 7)})` : "";
}

function uncheckedSummary(reason: PrCiUncheckedReason, prUrl: string | null) {
  const target = prUrl ?? "the pull request";
  switch (reason) {
    case "invalid_pr_url":
      return "The monitor does not have a valid GitHub pull request URL. The server did not check CI. Examine the pull request yourself.";
    case "no_credential":
      return `No GitHub token is set for this company or for the server. The server did not check CI for ${target}. Examine CI yourself, or add a GITHUB_TOKEN company secret.`;
    case "company_token_required":
      return `The server GitHub token cannot report on ${target}. Add a GITHUB_TOKEN secret for this company, then examine CI yourself.`;
    case "github_not_found":
      return `GitHub did not find ${target}, or the token cannot see it. Examine the URL and the token access.`;
    case "github_unauthorized":
      return `GitHub refused the token for ${target}. Examine the token and its repository access.`;
    case "github_rate_limited":
      return `GitHub rate-limited the CI check for ${target}. Examine CI yourself.`;
    case "github_unreachable":
    case "github_error":
      return `The server could not read CI from GitHub for ${target}. Examine CI yourself.`;
  }
}

/**
 * Decide the outcome of one due PR CI monitor check.
 *
 * Wake the assignee when CI is final (passed or failed), when the pull request is
 * merged or closed, when the check cannot be done (no credential, refused token), on a
 * manual check, or when the attempt budget or `timeoutAt` is spent. Otherwise CI is still
 * pending: reschedule for `now + interval` (clamped to `timeoutAt`) without a wake.
 * A transient GitHub failure counts as pending, so it does not wake the agent early.
 */
export async function decidePrCiMonitor(input: {
  externalRef: string | null | undefined;
  nextAttemptCount: number;
  maxAttempts: number | null | undefined;
  timeoutAt: string | null | undefined;
  now: Date;
  manual: boolean;
  resolveCredential: PrCiCredentialResolver;
  fetch?: PrCiFetch;
}): Promise<PrCiMonitorDecision> {
  const maxAttempts = input.maxAttempts ?? PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS;
  const ref = parseGitHubPullRequestUrl(input.externalRef);
  const base = {
    prUrl: ref?.url ?? null,
    headSha: null as string | null,
    failingChecks: [] as string[],
    pendingChecks: [] as string[],
    attempt: input.nextAttemptCount,
    maxAttempts,
    checkedAt: input.now.toISOString(),
    credentialSource: null as PrCiCredentialSource | null,
  };
  const unchecked = (reason: PrCiUncheckedReason): PrCiMonitorDecision => ({
    action: "wake",
    context: { ...base, status: "unchecked", reason, summary: uncheckedSummary(reason, base.prUrl) },
  });
  if (!ref) return unchecked("invalid_pr_url");

  const credential = await input.resolveCredential().catch(() => null);
  if (!credential) return unchecked("no_credential");
  base.credentialSource = credential.source;
  const instanceToken = credential.source === "server_env";

  const timeoutAt = input.timeoutAt ? new Date(input.timeoutAt) : null;
  const timedOut = Boolean(timeoutAt && !Number.isNaN(timeoutAt.getTime()) && input.now.getTime() >= timeoutAt.getTime());
  const budgetSpent = input.nextAttemptCount >= maxAttempts;
  const finalCheck = input.manual || timedOut || budgetSpent;
  const limitReason = input.manual ? "manual_check" : timedOut ? "timeout" : "attempts_exhausted";
  const reschedule = (context: PrCiWakeContext): PrCiMonitorDecision => {
    let next = new Date(input.now.getTime() + ref.intervalMs);
    if (timeoutAt && !Number.isNaN(timeoutAt.getTime()) && timeoutAt.getTime() < next.getTime()) next = timeoutAt;
    return { action: "reschedule", nextCheckAt: next, context };
  };

  const result = await fetchPullRequestCi({ ref, token: credential.token, fetch: input.fetch });
  if (!result.ok) {
    // An instance-wide token must not reveal whether a repository the company cannot
    // see exists, so "not found" and "private" give the same answer.
    if (instanceToken && result.reason === "github_not_found") return unchecked("company_token_required");
    if (TRANSIENT_REASONS.has(result.reason) && !finalCheck) {
      return reschedule({ ...base, status: "unchecked", reason: result.reason, summary: uncheckedSummary(result.reason, ref.url) });
    }
    return unchecked(result.reason);
  }
  if (instanceToken && result.isPrivate !== false) return unchecked("company_token_required");

  const context: PrCiWakeContext = {
    ...base,
    status: result.status,
    headSha: result.headSha,
    failingChecks: result.failingChecks,
    pendingChecks: result.pendingChecks,
    reason: null,
    summary: "",
  };
  const head = shortSha(result.headSha);
  switch (result.status) {
    case "merged":
      return { action: "wake", context: { ...context, summary: `The pull request ${ref.url} is merged${head}.` } };
    case "closed":
      return { action: "wake", context: { ...context, summary: `The pull request ${ref.url} is closed without a merge${head}.` } };
    case "passed":
      return { action: "wake", context: { ...context, summary: `CI passed for ${ref.url}${head}. ${result.passedCount} of ${result.totalChecks} checks passed.` } };
    case "failed":
      return { action: "wake", context: { ...context, summary: `CI failed for ${ref.url}${head}. Failed checks: ${list(result.failingChecks)}.` } };
    case "pending": {
      const pendingText = result.totalChecks === 0
        ? "The head commit has no CI checks yet."
        : `Pending checks: ${list(result.pendingChecks)}.`;
      if (!finalCheck) {
        return reschedule({ ...context, summary: `CI is still pending for ${ref.url}${head}. ${pendingText}` });
      }
      const why = limitReason === "manual_check"
        ? "A manual check found CI still pending"
        : limitReason === "timeout"
          ? "The monitor timeout is reached and CI is still pending"
          : `CI is still pending after ${input.nextAttemptCount} of ${maxAttempts} checks`;
      return {
        action: "wake",
        context: { ...context, reason: limitReason, summary: `${why} for ${ref.url}${head}. ${pendingText}` },
      };
    }
  }
}
