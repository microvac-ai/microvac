// Watch plan check deciders (ADR 0037 / MON-1768, MON-1785, MON-1786,
// MON-1787): map each check `type` to a `WatchPlanCheckDecision`.
//
// `pr_ci` reuses the existing PR CI monitor's decision logic (`decidePrCiMonitor`)
// read-only (`mergeOnGreen` is always false here: merging is its own `pr_merge`
// check type). The flake-retry budget ("1 automatic re-run of failed jobs per
// head SHA before waking") is not in this file yet (a future ticket).
//
// `pr_merge` merges the pull request with a merge commit pinned to the head SHA
// an earlier check verified (never squash or rebase; GitHub's branch protection
// decides, ADR 0032). It writes only with a company token that can write: the
// instance-wide server token never merges, same rule as `mergeOnGreen`. An
// already-merged pull request passes without writing, and outputs its merge SHA.
//
// `workflow_on_sha` and `npm_version` are read-only: they poll GitHub (and, for
// `npm_version`, the public npm registry) with two anchors relative to this
// check's own first attempt (`firstAttemptAt`, since no arm/template mechanism
// computes per-check absolute deadlines yet): an "appear" deadline and a
// "complete"/"catch up" deadline, both overridable per check via params.
//
// `http_content_match` (MON-1787) wraps the existing probe monitor decider
// (`decideProbeMonitor`) verbatim: same URL/match/attempts/timeout rules, no
// GitHub credential. `external_service` (MON-1787) has no automated check (same
// as the plain `external_service` monitor, docs/microvac/probe-monitors.md): an
// automatic tick always fails with a reason naming the service, pausing the
// plan so the assignee looks at it; a manual recheck (`manual: true`, the agent
// confirming it itself) passes the check.
import { decidePrCiMonitor, type PrCiCredential } from "../pr-ci-monitor/decide.js";
import {
  fetchPullRequestSnapshot,
  mergePullRequest,
  type PrCiFetch,
  type PrMergeFailureReason,
} from "../pr-ci-monitor/github.js";
import { HTTP_CONTENT_MATCH_MONITOR_KIND, parseGitHubPullRequestUrl, type ProbeMonitorMatch } from "@paperclipai/shared";
import { decideProbeMonitor, type HttpProbe } from "../probe-monitors/decide.js";
import { compareCommits, compareContainsBase, resolveWorkflowOnSha, type WorkflowRunRepoRef } from "./github-workflow-search.js";
import { fetchNpmDistTagVersion, resolveGitTagCommit, type NpmFetch } from "./npm-registry.js";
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
  /**
   * When this check was first attempted (the earliest recorded attempt), or
   * `null` on its very first attempt. The anchor `workflow_on_sha` and
   * `npm_version` count their default timeouts from (MON-1786).
   */
  firstAttemptAt: Date | null;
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

const WORKFLOW_ON_SHA_DEFAULT_APPEAR_TIMEOUT_MS = 15 * 60_000;
const WORKFLOW_ON_SHA_DEFAULT_COMPLETE_TIMEOUT_MS = 60 * 60_000;
const WORKFLOW_ON_SHA_DEFAULT_INTERVAL_MS = 2 * 60_000;
const NPM_VERSION_DEFAULT_TIMEOUT_MS = 30 * 60_000;
const NPM_VERSION_DEFAULT_INTERVAL_MS = 2 * 60_000;
const DEFAULT_TAG_PREFIX = "microvac-v";

/** Reasons worth a reschedule instead of an immediate failure: likely transient. */
const TRANSIENT_GITHUB_REASONS = new Set(["github_rate_limited", "github_error", "github_unreachable"]);

function readStringParam(params: Record<string, unknown>, key: string): string | null {
  const value = params[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readPositiveNumberParam(params: Record<string, unknown>, key: string, fallback: number): number {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function readRepoRef(params: Record<string, unknown>): WorkflowRunRepoRef | null {
  const ref = parseGitHubPullRequestUrl(readPrUrl(params));
  return ref ? { owner: ref.owner, repo: ref.repo } : null;
}

function readMergeSha(outputs: Record<string, unknown>): string | null {
  const value = outputs.mergeSha;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function formatMinutes(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export interface WorkflowOnShaCheckDeciderDeps {
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
}

/**
 * The `workflow_on_sha` check (ADR 0037 / MON-1786): finds the run of workflow
 * `params.workflowName` on `params.branch` whose head is the merge SHA an
 * earlier check verified. Default timeouts, both overridable per check and
 * counted from this check's first attempt (`appearTimeoutMs`: 15 minutes for
 * the run to appear; `completeTimeoutMs`: 1 hour for it to finish). A run
 * cancelled by concurrency is followed to the newest run of the same workflow
 * on the branch whose head commit contains the merge SHA (GitHub compare);
 * none found that way is a definitive failure, not a timeout.
 */
export function createWorkflowOnShaCheckDecider(deps: WorkflowOnShaCheckDeciderDeps): WatchPlanCheckDecider {
  return async (input) => {
    const workflowName = readStringParam(input.params, "workflowName");
    const branch = readStringParam(input.params, "branch");
    const ref = readRepoRef(input.params);
    if (!workflowName || !branch || !ref) {
      return { outcome: "failed", reason: "The workflow_on_sha check needs a valid prUrl, a workflowName and a branch." };
    }
    const mergeSha = readMergeSha(input.outputs);
    if (!mergeSha) {
      return { outcome: "failed", reason: "The workflow_on_sha check has no verified merge SHA: an earlier check must output one first." };
    }
    const credential = await deps.resolveCredential(input.companyId, input.issueId).catch(() => null);
    if (!credential) {
      return {
        outcome: "failed",
        reason: `No GitHub token is set for this company. Add a GITHUB_TOKEN secret or connect GitHub to watch the "${workflowName}" workflow on ${ref.owner}/${ref.repo}.`,
      };
    }
    const instanceToken = credential.source === "server_env";

    const anchor = input.firstAttemptAt ?? input.now;
    const appearTimeoutMs = readPositiveNumberParam(input.params, "appearTimeoutMs", WORKFLOW_ON_SHA_DEFAULT_APPEAR_TIMEOUT_MS);
    const completeTimeoutMs = readPositiveNumberParam(input.params, "completeTimeoutMs", WORKFLOW_ON_SHA_DEFAULT_COMPLETE_TIMEOUT_MS);
    const intervalMs = readPositiveNumberParam(input.params, "intervalMs", WORKFLOW_ON_SHA_DEFAULT_INTERVAL_MS);
    const appearDeadline = anchor.getTime() + appearTimeoutMs;
    const completeDeadline = anchor.getTime() + completeTimeoutMs;
    const shortSha = mergeSha.slice(0, 7);

    const resolved = await resolveWorkflowOnSha({
      ref, branch, workflowName, headSha: mergeSha, token: credential.token, fetch: deps.fetch,
    });
    if (!resolved.ok) {
      if (instanceToken && resolved.reason === "github_not_found") {
        return {
          outcome: "failed",
          reason: `The server's instance-wide GitHub token cannot see ${ref.owner}/${ref.repo}. Add a GITHUB_TOKEN company secret or connect GitHub.`,
        };
      }
      if (TRANSIENT_GITHUB_REASONS.has(resolved.reason) && input.now.getTime() < completeDeadline) {
        return {
          outcome: "pending",
          nextCheckAt: new Date(Math.min(input.now.getTime() + intervalMs, completeDeadline)),
          note: `GitHub was unreachable while looking for the "${workflowName}" run (${resolved.reason}).`,
        };
      }
      return { outcome: "failed", reason: `GitHub could not be read while looking for the "${workflowName}" run on ${ref.owner}/${ref.repo}: ${resolved.reason}.` };
    }

    if (resolved.outcome === "cancelled_no_successor") {
      return {
        outcome: "failed",
        reason: `The "${workflowName}" run for merge commit ${shortSha} was cancelled (likely by a concurrent run), and no newer run of "${workflowName}" on ${branch} has a head commit that contains it.`,
      };
    }

    if (resolved.outcome === "not_appeared") {
      if (input.now.getTime() >= appearDeadline) {
        return { outcome: "failed", reason: `No "${workflowName}" run appeared for merge commit ${shortSha} on ${branch} within ${formatMinutes(appearTimeoutMs)}.` };
      }
      return {
        outcome: "pending",
        nextCheckAt: new Date(Math.min(input.now.getTime() + intervalMs, appearDeadline)),
        note: `Waiting for a "${workflowName}" run on ${branch} for merge commit ${shortSha}.`,
      };
    }

    const { run, followedFromCancelled } = resolved;
    if (!run.completed) {
      if (input.now.getTime() >= completeDeadline) {
        return { outcome: "failed", reason: `The "${workflowName}" run (${run.htmlUrl ?? `run ${run.runId}`}) did not complete within ${formatMinutes(completeTimeoutMs)}.` };
      }
      return {
        outcome: "pending",
        nextCheckAt: new Date(Math.min(input.now.getTime() + intervalMs, completeDeadline)),
        note: `The "${workflowName}" run is still ${run.runStatus}.`,
      };
    }
    if (run.conclusion === "success") {
      return {
        outcome: "passed",
        outputs: { workflowRunUrl: run.htmlUrl },
        note: `The "${workflowName}" run passed${followedFromCancelled ? " (the originally triggered run was cancelled by concurrency; this one superseded it)" : ""}: ${run.htmlUrl ?? run.runId}.`,
      };
    }
    return { outcome: "failed", reason: `The "${workflowName}" run (${run.htmlUrl ?? run.runId}) finished with conclusion "${run.conclusion}".` };
  };
}

export interface NpmVersionCheckDeciderDeps {
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
  /** The npm registry fetch; tests inject a fake instead of the public registry. */
  npmFetch?: NpmFetch;
  /** The npm registry base URL (default `https://registry.npmjs.org`). */
  registry?: string;
}

/**
 * The `npm_version` check (ADR 0037 / MON-1786): reads `params.package`'s
 * `params.distTag` version from the npm registry, resolves the matching
 * semantic-release git tag (`${tagPrefix}${version}`, default prefix
 * `microvac-v`) to its commit, and passes once that commit contains the merge
 * SHA an earlier check verified. Tolerates npm registry lag up to
 * `versionTimeoutMs` (default 30 minutes) from this check's first attempt;
 * past that, fails with a reason that names both possible causes (registry
 * lag, or a release-less merge such as one with only refactor/chore commits)
 * since the two are not distinguishable from here.
 */
export function createNpmVersionCheckDecider(deps: NpmVersionCheckDeciderDeps): WatchPlanCheckDecider {
  return async (input) => {
    const packageName = readStringParam(input.params, "package");
    const distTag = readStringParam(input.params, "distTag");
    const ref = readRepoRef(input.params);
    if (!packageName || !distTag || !ref) {
      return { outcome: "failed", reason: "The npm_version check needs a valid prUrl, a package and a distTag." };
    }
    const tagPrefix = readStringParam(input.params, "tagPrefix") ?? DEFAULT_TAG_PREFIX;
    const mergeSha = readMergeSha(input.outputs);
    if (!mergeSha) {
      return { outcome: "failed", reason: "The npm_version check has no verified merge SHA: an earlier check must output one first." };
    }
    const credential = await deps.resolveCredential(input.companyId, input.issueId).catch(() => null);
    if (!credential) {
      return {
        outcome: "failed",
        reason: `No GitHub token is set for this company. Add a GITHUB_TOKEN secret or connect GitHub to check the release tag on ${ref.owner}/${ref.repo}.`,
      };
    }
    const instanceToken = credential.source === "server_env";

    const anchor = input.firstAttemptAt ?? input.now;
    const timeoutMs = readPositiveNumberParam(input.params, "versionTimeoutMs", NPM_VERSION_DEFAULT_TIMEOUT_MS);
    const intervalMs = readPositiveNumberParam(input.params, "intervalMs", NPM_VERSION_DEFAULT_INTERVAL_MS);
    const deadline = anchor.getTime() + timeoutMs;
    const timedOut = input.now.getTime() >= deadline;
    const shortSha = mergeSha.slice(0, 7);
    const reschedule = (note: string): WatchPlanCheckDecision => ({
      outcome: "pending",
      nextCheckAt: new Date(Math.min(input.now.getTime() + intervalMs, deadline)),
      note,
    });

    const distTagResult = await fetchNpmDistTagVersion({ packageName, distTag, registry: deps.registry, fetch: deps.npmFetch });
    if (!distTagResult.ok) {
      if (distTagResult.reason === "npm_unreachable" && !timedOut) {
        return reschedule(`The npm registry was unreachable for "${packageName}".`);
      }
      return { outcome: "failed", reason: `Could not read the "${distTag}" dist-tag of "${packageName}" from the npm registry: ${distTagResult.reason}.` };
    }
    const version = distTagResult.version;
    const tag = `${tagPrefix}${version}`;

    const tagCommit = await resolveGitTagCommit({ ref, tag, token: credential.token, fetch: deps.fetch });
    if (!tagCommit.ok) {
      if (instanceToken && tagCommit.reason === "github_not_found") {
        return {
          outcome: "failed",
          reason: `The server's instance-wide GitHub token cannot see ${ref.owner}/${ref.repo}. Add a GITHUB_TOKEN company secret or connect GitHub.`,
        };
      }
      if (tagCommit.reason === "github_not_found" && !timedOut) {
        return reschedule(`npm's "${distTag}" dist-tag already points at ${version}, but the git tag "${tag}" is not visible on GitHub yet.`);
      }
      if (TRANSIENT_GITHUB_REASONS.has(tagCommit.reason) && !timedOut) {
        return reschedule(`GitHub was unreachable while reading the "${tag}" tag (${tagCommit.reason}).`);
      }
      return { outcome: "failed", reason: `Could not read the "${tag}" git tag from GitHub: ${tagCommit.reason}.` };
    }

    const compare = await compareCommits({ ref, base: mergeSha, head: tagCommit.sha, token: credential.token, fetch: deps.fetch });
    if (!compare.ok) {
      if (TRANSIENT_GITHUB_REASONS.has(compare.reason) && !timedOut) {
        return reschedule(`GitHub was unreachable while comparing the merge commit ${shortSha} to the "${tag}" tag.`);
      }
      return { outcome: "failed", reason: `Could not compare the merge commit ${shortSha} to the "${tag}" tag on GitHub: ${compare.reason}.` };
    }
    if (compareContainsBase(compare.status)) {
      return {
        outcome: "passed",
        outputs: { version, tag },
        note: `npm's "${distTag}" dist-tag of "${packageName}" is ${version} (tag ${tag}), which contains the merge ${shortSha}.`,
      };
    }
    if (!timedOut) {
      return reschedule(`npm's "${distTag}" dist-tag of "${packageName}" is still ${version} (tag ${tag}), which does not contain the merge ${shortSha} yet.`);
    }
    return {
      outcome: "failed",
      reason:
        `npm's "${distTag}" dist-tag of "${packageName}" is ${version} (tag ${tag}), whose commit does not contain the merge ${shortSha}, ` +
        `${formatMinutes(timeoutMs)} after the release workflow passed. This can mean the npm registry has not caught up yet, or that no new version ` +
        `was released for this merge (for example, only refactor/chore commits). Examine the dist-tag and the release workflow yourself.`,
    };
  };
}

function readMatchParam(params: Record<string, unknown>): ProbeMonitorMatch | null {
  const raw = params.match;
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (value.type !== "literal" && value.type !== "regex") return null;
  if (typeof value.pattern !== "string") return null;
  return {
    type: value.type,
    pattern: value.pattern,
    header: typeof value.header === "string" ? value.header : null,
    negate: value.negate === true,
  };
}

export interface HttpContentMatchCheckDeciderDeps {
  /** Default: `fetchHttpProbe` (SSRF guard, 10 s, 1 MiB), same as the plain monitor. */
  httpProbe?: HttpProbe;
}

/**
 * The `http_content_match` check (ADR 0037 / MON-1787): fetches `params.url`
 * and wakes once the body (or one response header) matches `params.match`.
 * Wraps the existing probe monitor decider (`decideProbeMonitor`) verbatim —
 * same URL validation, SSRF guard, attempt budget and `timeoutAt` rules as
 * the plain `http_content_match` monitor (docs/microvac/probe-monitors.md).
 */
export function createHttpContentMatchCheckDecider(deps: HttpContentMatchCheckDeciderDeps = {}): WatchPlanCheckDecider {
  return async (input) => {
    const decision = await decideProbeMonitor({
      kind: HTTP_CONTENT_MATCH_MONITOR_KIND,
      externalRef: readStringParam(input.params, "url"),
      match: readMatchParam(input.params),
      nextAttemptCount: input.nextAttemptCount,
      maxAttempts: readMaxAttempts(input.params),
      timeoutAt: readTimeoutAt(input.params),
      now: input.now,
      manual: input.manual,
      httpProbe: deps.httpProbe,
    });
    if (decision.action === "reschedule") {
      return { outcome: "pending", nextCheckAt: decision.nextCheckAt, note: decision.context.summary };
    }
    if (decision.context.status === "matched") {
      return { outcome: "passed", outputs: {}, note: decision.context.summary };
    }
    // `unchecked` (invalid url/match, blocked address) or `pending` with the
    // attempt budget or timeout spent: neither can still succeed on its own.
    return { outcome: "failed", reason: decision.context.summary };
  };
}

/**
 * The `external_service` check (ADR 0037 / MON-1787): names a condition the
 * server cannot verify itself (`params.serviceName`, optional `params.notes`),
 * mirroring the plain `external_service` monitor (docs/microvac/probe-monitors.md),
 * which has no automated check either and always wakes when due. An automatic
 * tick therefore always fails, pausing the plan so the assignee looks at the
 * service; a manual recheck (`manual: true`, the assignee confirming it looked
 * and the condition holds) passes the check.
 */
export function createExternalServiceCheckDecider(): WatchPlanCheckDecider {
  return async (input) => {
    const serviceName = readStringParam(input.params, "serviceName");
    if (!serviceName) {
      return { outcome: "failed", reason: "The external_service check needs a serviceName." };
    }
    if (input.manual) {
      return { outcome: "passed", outputs: {}, note: `"${serviceName}" was manually confirmed.` };
    }
    const notes = readStringParam(input.params, "notes");
    return {
      outcome: "failed",
      reason:
        `"${serviceName}" cannot be checked automatically${notes ? `: ${notes}` : "."} ` +
        "Check it yourself, then resume this check with a manual recheck.",
    };
  };
}
