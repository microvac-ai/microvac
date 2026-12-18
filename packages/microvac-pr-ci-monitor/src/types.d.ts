// Hand-authored declarations for TypeScript callers in `server/src` (same
// pattern as `@microvac/plugin-sales`'s `host.d.ts`): the package's own files
// are plain JS with JSDoc (`@ts-check`), checked by this package's own
// `tsc --noEmit`, but a consumer importing types across the package boundary
// needs a `.d.ts`, so this file restates the exported shapes by hand. Keep it
// in sync with `src/decide.js`, `src/github.js`, `src/policy.js`.

// Host face (MON-1852, ADR 0017): see `src/index.js` for the full contract.
export declare const name: "@microvac/plugin-pr-ci-monitor";
export declare const inject: readonly ["microvacPorts"];
export declare function apply(ctx: {
  microvacPorts: { open<T>(name: string): T };
  effect(start: () => () => void, label?: string): unknown;
}): void;

export declare const AGENT_CI_MONITOR_REFUSAL: string;
export declare function isGenericCiWaitMonitor(monitor: unknown): boolean;
export declare function shouldRefuseAgentCiWait(actor: { type?: string | null } | null | undefined, monitor: unknown, policyEnabled: boolean): boolean;

export type PrCiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface GitHubPullRequestFixture {
  state: "open" | "closed" | string;
  merged?: boolean | null;
  merged_at?: string | null;
  draft?: boolean | null;
  mergeable?: boolean | null;
  mergeable_state?: string | null;
  head?: { sha?: string | null } | null;
  base?: { repo?: { private?: boolean | null } | null } | null;
  merge_commit_sha?: string | null;
}

export interface GitHubCheckRunFixture {
  id: number;
  name: string;
  status: "queued" | "in_progress" | "completed" | "waiting" | "requested" | "pending" | string;
  conclusion?: string | null;
}

export interface GitHubCommitStatusFixture {
  context: string;
  state: "pending" | "success" | "failure" | "error" | string;
}

export type PrCiStatus = "passed" | "failed" | "pending" | "merged" | "closed";

export interface PrCiClassification {
  status: PrCiStatus;
  headSha: string | null;
  failingChecks: string[];
  pendingChecks: string[];
  passedCount: number;
  totalChecks: number;
  mergeable: boolean | null;
  mergeableState: string | null;
  draft: boolean;
}

export declare function classifyPullRequestCi(input: {
  pullRequest: GitHubPullRequestFixture;
  checkRuns: readonly GitHubCheckRunFixture[];
  statuses: readonly GitHubCommitStatusFixture[];
}): PrCiClassification;

export type PrCiFetchResult =
  | ({ ok: true; isPrivate: boolean | null } & PrCiClassification)
  | { ok: false; reason: "github_not_found" | "github_unauthorized" | "github_rate_limited" | "github_error" | "github_unreachable"; httpStatus?: number };

export type GitHubFetchFailure = Extract<PrCiFetchResult, { ok: false }>;
export type GitHubJsonGetter = <T>(url: string) => Promise<{ ok: true; body: T } | GitHubFetchFailure>;

export declare function createGitHubJsonGetter(input: {
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
  userAgent?: string;
}): GitHubJsonGetter;

export declare function gitHubRepoApiPath(ref: { owner: string; repo: string }): string;

export declare function fetchPullRequestCi(input: {
  ref: { owner: string; repo: string; number: number };
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<PrCiFetchResult>;

export interface GitHubPullRequestSnapshot {
  headSha: string | null;
  state: "open" | "closed" | string;
  merged: boolean;
  mergeCommitSha: string | null;
  mergeable: boolean | null;
  mergeableState: string | null;
  draft: boolean;
}

export type PullRequestSnapshotResult = { ok: true; snapshot: GitHubPullRequestSnapshot } | GitHubFetchFailure;

export declare function fetchPullRequestSnapshot(input: {
  ref: { owner: string; repo: string; number: number };
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<PullRequestSnapshotResult>;

export type PrMergeFailureReason =
  | "not_mergeable"
  | "head_changed"
  | "merge_forbidden"
  | "github_not_found"
  | "github_rate_limited"
  | "github_error"
  | "github_unreachable";

export type PrMergeResult =
  | { ok: true; sha: string }
  | { ok: false; reason: PrMergeFailureReason; httpStatus?: number; message: string | null };

export declare function mergePullRequest(input: {
  ref: { owner: string; repo: string; number: number };
  token: string;
  sha: string;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<PrMergeResult>;

export type PrCiCredentialSource = "company_secret" | "managed_connection" | "server_env";
export type PrCiCredential = { token: string; source: PrCiCredentialSource };
export type PrCiCredentialResolver = () => Promise<PrCiCredential | null>;

export interface PrCiCredentialSources {
  managed: (companyId: string, context: { issueId: string; responsibleUserId: string | null; agentId: string | null }) =>
    Promise<{ configured: boolean; credential?: { token: string }; error?: string }>;
  legacy: (companyId: string) => Promise<PrCiCredential | null>;
  issue: (companyId: string, issueId: string) => Promise<{ responsibleUserId: string | null; assigneeAgentId: string | null } | null>;
}

export declare function resolvePrCiCredential(companyId: string, issueId: string, sources: PrCiCredentialSources): Promise<PrCiCredential | null>;

export type PrCiUncheckedReason =
  | "invalid_pr_url"
  | "no_credential"
  | "company_token_required"
  | "github_not_found"
  | "github_unauthorized"
  | "github_rate_limited"
  | "github_error"
  | "github_unreachable";

export type PrCiMergeFailureReason = PrMergeFailureReason | "merge_credential_unavailable" | "merge_conflict" | "draft";

export interface PrCiMergeAttempt {
  method: "merge";
  outcome: "merged" | "failed";
  mergeSha: string | null;
  reason: PrCiMergeFailureReason | null;
  message: string | null;
}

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
  reason: PrCiUncheckedReason | "attempts_exhausted" | "timeout" | "manual_check" | null;
  summary: string;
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
  | { action: "merged"; context: PrCiWakeContext };

export declare function decidePrCiMonitor(input: {
  externalRef: string | null | undefined;
  nextAttemptCount: number;
  maxAttempts: number | null | undefined;
  timeoutAt: string | null | undefined;
  now: Date;
  manual: boolean;
  mergeOnGreen?: boolean | null;
  resolveCredential: PrCiCredentialResolver;
  fetch?: PrCiFetch;
}): Promise<PrCiMonitorDecision>;

export type PrCiExternalRefResult = { ok: true; value: string | undefined } | { ok: false; message: string };
export type PrCiMergeOnGreenResult = { ok: true; value: true | null } | { ok: false; message: string };

export declare function normalizePrCiMonitorExternalRef(
  kind: string | null | undefined,
  externalRef: string | null | undefined,
): PrCiExternalRefResult;

export declare function normalizePrCiMergeOnGreen(
  kind: string | null | undefined,
  mergeOnGreen: boolean | null | undefined,
): PrCiMergeOnGreenResult;

export declare function isDisplayablePrCiMonitorExternalRef(value: string | null | undefined): value is string;

// Keep in sync with `src/scheduler-hook.js`.

export interface ClaimedMonitorRow {
  id: string;
  companyId: string;
  executionPolicy: Record<string, unknown> | null;
}

export type MergedTaskClose = { closed: true } | { closed: false; reason: string };

/** What `evaluate` needs from the database and services it reaches (structurally the
 *  server's `PrCiMonitorPort`, `server/src/microvac/pr-ci-monitor/port.ts`). */
export interface PrCiMonitorPort {
  credentialSources(): PrCiCredentialSources;
  reschedule(claimed: ClaimedMonitorRow, claimCondition: unknown, input: {
    nextCheckAt: Date; nextAttemptCount: number; context: PrCiWakeContext; now: Date; activitySource: string;
    extendLimits?: { maxAttempts: number; timeoutAt: Date };
  }): Promise<boolean>;
  recordResultComment(claimed: ClaimedMonitorRow, context: PrCiWakeContext, scheduledAtIso: string): Promise<string | null>;
  closeMergedTask(claimed: ClaimedMonitorRow, claimCondition: unknown, input: {
    context: PrCiWakeContext; now: Date; activitySource: string;
  }): Promise<MergedTaskClose>;
}

export interface PrCiMonitorHookDeps {
  resolveCredential?: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
  onCloseMergedTaskError?: (err: unknown, issueId: string) => void;
}

export type PrCiEvaluation =
  | { outcome: "rescheduled"; nextCheckAt: string }
  | { outcome: "wake"; wakeContext: { prCi: PrCiWakeContext; wakeCommentId?: string; wakeCommentIds?: string[] } }
  | { outcome: "merged"; prCi: PrCiWakeContext; commentId: string | null };

export declare function createPrCiMonitorHook(port: PrCiMonitorPort, deps?: PrCiMonitorHookDeps): {
  isPrCiMonitor(monitor: { kind?: string | null } | null | undefined): boolean;
  evaluate(claimed: ClaimedMonitorRow, input: {
    monitor: { kind?: string | null; externalRef?: string | null; maxAttempts?: number | null; timeoutAt?: string | null; mergeOnGreen?: boolean | null } | null;
    nextAttemptCount: number;
    scheduledAtIso: string;
    now: Date;
    activitySource: "manual" | "scheduled";
    claimCondition: unknown;
  }): Promise<PrCiEvaluation | null>;
};
