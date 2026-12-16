// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): decide what a due
// `github_pr_checks` monitor does. Pure apart from the injected credential
// resolver and fetch, so the reschedule-or-wake rule is unit-tested.

import {
  parseGitHubPullRequestUrl,
  PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS,
  PR_CI_MONITOR_RUNNING_GRACE_MS,
} from "@paperclipai/shared";

/** The `maxAttempts` ceiling of the monitor policy schema. */
const PR_CI_MONITOR_MAX_ATTEMPTS_CAP = 100;
import {
  fetchPullRequestCi,
  mergePullRequest,
  type PrCiFetch,
  type PrCiStatus,
  type PrMergeFailureReason,
} from "./github.js";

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

/** Why a `mergeOnGreen` monitor could not merge a pull request whose CI passed. */
export type PrCiMergeFailureReason =
  | PrMergeFailureReason
  | "merge_credential_unavailable"
  | "merge_conflict"
  | "draft";

/** The merge a `mergeOnGreen` monitor attempted (MON-1665). */
export interface PrCiMergeAttempt {
  method: "merge";
  outcome: "merged" | "failed";
  /** The merge commit, when the server merged. */
  mergeSha: string | null;
  reason: PrCiMergeFailureReason | null;
  /** GitHub's error message, when it gave one. */
  message: string | null;
}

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
  /** Only on a `mergeOnGreen` monitor whose CI passed: the merge the server attempted. */
  merge?: PrCiMergeAttempt;
}

export type PrCiMonitorDecision =
  | {
      action: "reschedule";
      nextCheckAt: Date;
      context: PrCiWakeContext;
      /** MON-1867: raise the monitor's limits once, while checks are still running. */
      extendLimits?: { maxAttempts: number; timeoutAt: Date };
    }
  | { action: "wake"; context: PrCiWakeContext }
  /** `mergeOnGreen`: CI passed and the server merged the pull request. No wake by itself. */
  | { action: "merged"; context: PrCiWakeContext };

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

function mergeFailureText(reason: PrCiMergeFailureReason, message: string | null) {
  const detail = message ? ` GitHub said: "${message}"` : "";
  switch (reason) {
    case "merge_credential_unavailable":
      return "the only GitHub token is the server token, which never merges. Connect GitHub for this company (Settings > Connections) or add a GITHUB_TOKEN company secret";
    case "merge_conflict":
      return "it has a merge conflict with its base branch";
    case "draft":
      return "it is still a draft";
    case "not_mergeable":
      return `GitHub refused the merge (branch protection, required review, or a branch that is not up to date).${detail}`;
    case "head_changed":
      return `its head changed after the CI check.${detail}`;
    case "merge_forbidden":
      return `the GitHub token may not merge in this repository.${detail}`;
    case "github_not_found":
      return `GitHub did not find it, or the token cannot see it.${detail}`;
    case "github_rate_limited":
      return "GitHub rate-limited the merge";
    case "github_unreachable":
    case "github_error":
      return `GitHub did not complete the merge.${detail}`;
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
  /** Merge the pull request with a merge commit once CI passed (MON-1665). */
  mergeOnGreen?: boolean | null;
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
    case "passed": {
      const passedText = `${result.passedCount} of ${result.totalChecks} checks passed.`;
      if (!input.mergeOnGreen) {
        return { action: "wake", context: { ...context, summary: `CI passed for ${ref.url}${head}. ${passedText}` } };
      }
      // MON-1665: the server merges with a merge commit instead of waking the agent
      // to do it. Every failure wakes the agent with the reason.
      const failed = (reason: PrCiMergeFailureReason, message: string | null = null): PrCiMonitorDecision => ({
        action: "wake",
        context: {
          ...context,
          merge: { method: "merge", outcome: "failed", mergeSha: null, reason, message },
          summary: `CI passed for ${ref.url}${head}, but the server did not merge it: ${mergeFailureText(reason, message)}. ` +
            `${passedText} Merge it yourself (merge commit) or fix the cause.`,
        },
      });
      // The instance-wide token is only trusted to read public repositories.
      if (instanceToken) return failed("merge_credential_unavailable");
      if (result.draft) return failed("draft");
      if (result.mergeable === false) {
        return failed(result.mergeableState === "dirty" ? "merge_conflict" : "not_mergeable");
      }
      if (!result.headSha) return failed("github_error");
      const merged = await mergePullRequest({ ref, token: credential.token, sha: result.headSha, fetch: input.fetch });
      if (!merged.ok) return failed(merged.reason, merged.message);
      return {
        action: "merged",
        context: {
          ...context,
          status: "merged",
          merge: { method: "merge", outcome: "merged", mergeSha: merged.sha, reason: null, message: null },
          summary: `CI passed for ${ref.url}${head} and the server merged it with a merge commit: ${merged.sha}. ${passedText}`,
        },
      };
    }
    case "failed":
      return { action: "wake", context: { ...context, summary: `CI failed for ${ref.url}${head}. Failed checks: ${list(result.failingChecks)}.` } };
    case "pending": {
      const pendingText = result.totalChecks === 0
        ? "The head commit has no CI checks yet."
        : `Pending checks: ${list(result.pendingChecks)}.`;
      if (!finalCheck) {
        return reschedule({ ...context, summary: `CI is still pending for ${ref.url}${head}. ${pendingText}` });
      }
      // MON-1867: the attempt budget is spent but checks are still running, and
      // nobody bounded the wait with a timeout. Wake-free waiting costs nothing,
      // while a wake here only makes the agent re-arm the monitor at the cost of
      // a full model run: extend the limits once, bounded by a timeout.
      if (limitReason === "attempts_exhausted" && result.pendingChecks.length > 0 && !timeoutAt) {
        const graceTimeoutAt = new Date(input.now.getTime() + PR_CI_MONITOR_RUNNING_GRACE_MS);
        const graceAttempts = Math.ceil(PR_CI_MONITOR_RUNNING_GRACE_MS / ref.intervalMs);
        const extendedMaxAttempts = Math.min(PR_CI_MONITOR_MAX_ATTEMPTS_CAP, input.nextAttemptCount + graceAttempts);
        if (extendedMaxAttempts > input.nextAttemptCount) {
          const graceHours = Math.round(PR_CI_MONITOR_RUNNING_GRACE_MS / 3_600_000);
          return {
            action: "reschedule",
            nextCheckAt: new Date(input.now.getTime() + ref.intervalMs),
            context: {
              ...context,
              maxAttempts: extendedMaxAttempts,
              summary: `CI is still pending for ${ref.url}${head} after the ${maxAttempts}-check budget, and checks are still running: waiting up to ${graceHours} h more without a wake. ${pendingText}`,
            },
            extendLimits: { maxAttempts: extendedMaxAttempts, timeoutAt: graceTimeoutAt },
          };
        }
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
