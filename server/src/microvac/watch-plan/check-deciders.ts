// Watch plan check deciders (ADR 0037 / MON-1768, MON-1785): map each check
// `type` to a `WatchPlanCheckDecision`.
//
// `pr_ci` reuses the existing PR CI monitor's decision logic (`decidePrCiMonitor`)
// read-only (`mergeOnGreen` is always false here: merging is its own `pr_merge`
// check type). The flake-retry budget ("1 automatic re-run of failed jobs per
// head SHA before waking") and the `workflow_on_sha`/`npm_version`/probe
// deciders are not in this file yet (MON-1768-C/D).
//
// `pr_merge` merges the pull request with a merge commit pinned to the head SHA
// an earlier check verified (never squash or rebase; GitHub's branch protection
// decides, ADR 0032). It writes only with a company token that can write: the
// instance-wide server token never merges, same rule as `mergeOnGreen`. An
// already-merged pull request passes without writing, and outputs its merge SHA.
import { decidePrCiMonitor, type PrCiCredential } from "../pr-ci-monitor/decide.js";
import {
  fetchPullRequestSnapshot,
  mergePullRequest,
  type PrCiFetch,
  type PrMergeFailureReason,
} from "../pr-ci-monitor/github.js";
import { parseGitHubPullRequestUrl } from "@paperclipai/shared";
import type { WatchPlanCheckDecision } from "./engine.js";

export interface WatchPlanCheckDeciderInput {
  companyId: string;
  issueId: string;
  params: Record<string, unknown>;
  /** Outputs accumulated from the earlier checks in the plan (e.g. the verified head SHA). */
  outputs: Record<string, unknown>;
  nextAttemptCount: number;
  now: Date;
  manual: boolean;
}

export type WatchPlanCheckDecider = (input: WatchPlanCheckDeciderInput) => Promise<WatchPlanCheckDecision>;

export interface PrCiCheckDeciderDeps {
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
}

function readPrUrl(params: Record<string, unknown>): string | null {
  const value = params.prUrl;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readMaxAttempts(params: Record<string, unknown>): number | null {
  const value = params.maxAttempts;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readTimeoutAt(params: Record<string, unknown>): string | null {
  const value = params.timeoutAt;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The `pr_ci` check: waits for the PR's CI to finish, then hands its head SHA downstream. */
export function createPrCiCheckDecider(deps: PrCiCheckDeciderDeps): WatchPlanCheckDecider {
  return async (input) => {
    const decision = await decidePrCiMonitor({
      externalRef: readPrUrl(input.params),
      nextAttemptCount: input.nextAttemptCount,
      maxAttempts: readMaxAttempts(input.params),
      timeoutAt: readTimeoutAt(input.params),
      now: input.now,
      manual: input.manual,
      mergeOnGreen: false,
      resolveCredential: () => deps.resolveCredential(input.companyId, input.issueId),
      fetch: deps.fetch,
    });
    if (decision.action === "reschedule") {
      return { outcome: "pending", nextCheckAt: decision.nextCheckAt, note: decision.context.summary };
    }
    // `action` is "wake" here: `mergeOnGreen: false` never yields "merged".
    switch (decision.context.status) {
      case "passed":
      case "merged":
        return { outcome: "passed", outputs: { headSha: decision.context.headSha }, note: decision.context.summary };
      case "failed":
      case "closed":
      case "unchecked":
        return { outcome: "failed", reason: decision.context.summary };
      case "pending":
        // The reschedule budget or timeout is spent and CI is still pending.
        return { outcome: "failed", reason: decision.context.summary };
    }
  };
}

export interface PrMergeCheckDeciderDeps {
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
}

function readVerifiedHeadSha(outputs: Record<string, unknown>): string | null {
  const value = outputs.headSha;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function mergeFailureReasonText(reason: PrMergeFailureReason, prUrl: string, message: string | null): string {
  const detail = message ? ` GitHub said: "${message}"` : "";
  switch (reason) {
    case "not_mergeable":
      return `GitHub refused the merge of ${prUrl} (branch protection, a required review, or a branch that is not up to date).${detail}`;
    case "head_changed":
      return `The head of ${prUrl} changed since the verified SHA; a new commit landed on the pull request.${detail}`;
    case "merge_forbidden":
      return `The GitHub token may not merge ${prUrl}.${detail}`;
    case "github_not_found":
      return `GitHub did not find ${prUrl}, or the token cannot see it.${detail}`;
    case "github_rate_limited":
      return `GitHub rate-limited the merge of ${prUrl}.${detail}`;
    case "github_unreachable":
    case "github_error":
      return `GitHub did not complete the merge of ${prUrl}.${detail}`;
  }
}

/**
 * The `pr_merge` check (ADR 0037 / MON-1785): merges the pull request with a
 * merge commit pinned to the head SHA an earlier check verified (never squash
 * or rebase; GitHub's branch protection decides the outcome, ADR 0032).
 * Writes only with a company token that can write: the instance-wide server
 * token never merges (same rule as `mergeOnGreen`). An already-merged pull
 * request passes without writing, and outputs its merge SHA.
 */
export function createPrMergeCheckDecider(deps: PrMergeCheckDeciderDeps): WatchPlanCheckDecider {
  return async (input) => {
    const ref = parseGitHubPullRequestUrl(readPrUrl(input.params));
    if (!ref) return { outcome: "failed", reason: "The pr_merge check has no valid GitHub pull request URL." };

    const headSha = readVerifiedHeadSha(input.outputs);
    if (!headSha) {
      return { outcome: "failed", reason: "The pr_merge check has no verified head SHA: an earlier check must output one first." };
    }

    const credential = await deps.resolveCredential(input.companyId, input.issueId).catch(() => null);
    if (!credential) {
      return { outcome: "failed", reason: `No GitHub token is set for this company. Add a GITHUB_TOKEN secret or connect GitHub to merge ${ref.url}.` };
    }
    if (credential.source === "server_env") {
      return {
        outcome: "failed",
        reason: `The only GitHub token available is the server's instance-wide token, which never merges. Connect GitHub for this company (Settings > Connections) or add a GITHUB_TOKEN company secret to merge ${ref.url}.`,
      };
    }

    const snapshot = await fetchPullRequestSnapshot({ ref, token: credential.token, fetch: deps.fetch });
    if (!snapshot.ok) {
      return { outcome: "failed", reason: `GitHub could not be read for ${ref.url}: ${snapshot.reason}.` };
    }
    if (snapshot.snapshot.merged) {
      const mergeSha = snapshot.snapshot.mergeCommitSha ?? snapshot.snapshot.headSha ?? headSha;
      return { outcome: "passed", outputs: { mergeSha }, note: `The pull request ${ref.url} is already merged (${mergeSha.slice(0, 7)}).` };
    }
    if (snapshot.snapshot.state === "closed") {
      return { outcome: "failed", reason: `The pull request ${ref.url} is closed without a merge.` };
    }

    const merged = await mergePullRequest({ ref, token: credential.token, sha: headSha, fetch: deps.fetch });
    if (!merged.ok) {
      return { outcome: "failed", reason: mergeFailureReasonText(merged.reason, ref.url, merged.message) };
    }
    return {
      outcome: "passed",
      outputs: { mergeSha: merged.sha },
      note: `The pull request ${ref.url} was merged with a merge commit: ${merged.sha}.`,
    };
  };
}
