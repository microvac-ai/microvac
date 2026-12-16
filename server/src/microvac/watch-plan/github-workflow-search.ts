// Watch plan `workflow_on_sha` check helpers (ADR 0037 / MON-1786): list a
// repository's GitHub Actions runs for a branch (optionally filtered to one
// head commit) and compare two commits, so the check decider can find the
// run of a named workflow triggered by a merge commit, and follow a
// concurrency-cancelled run to the newer one that superseded it (ADR 0037,
// grill-notes-watch-plan.md round 3).
//
// Reuses the PR CI monitor's GitHub GET helper and the `github_workflow_run`
// probe monitor's run classification, so errors and run shapes map the same
// way everywhere in the codebase.

import { createGitHubJsonGetter, gitHubRepoApiPath, type GitHubFetchFailure, type PrCiFetch } from "@microvac/plugin-pr-ci-monitor";
import { classifyWorkflowRun, type GitHubWorkflowRunFixture } from "../probe-monitors/github-workflow.js";

export interface WorkflowRunRepoRef {
  owner: string;
  repo: string;
}

export interface WorkflowRunListItem {
  runId: number;
  workflowName: string | null;
  completed: boolean;
  runStatus: string;
  conclusion: string | null;
  headSha: string | null;
  htmlUrl: string | null;
}

export type WorkflowRunListResult = { ok: true; runs: WorkflowRunListItem[] } | GitHubFetchFailure;

/**
 * Lists workflow runs for a branch, optionally filtered to one head commit
 * (`GET /repos/{o}/{r}/actions/runs?branch=...&head_sha=...`, both supported
 * query parameters of GitHub's "list workflow runs for a repository").
 */
export async function listWorkflowRuns(input: {
  ref: WorkflowRunRepoRef;
  branch: string;
  headSha?: string;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<WorkflowRunListResult> {
  const getJson = createGitHubJsonGetter({
    token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs, userAgent: "microvac-watch-plan",
  });
  const query = new URLSearchParams({ branch: input.branch, per_page: "50" });
  if (input.headSha) query.set("head_sha", input.headSha);
  const result = await getJson<{ workflow_runs?: GitHubWorkflowRunFixture[] }>(
    `${gitHubRepoApiPath(input.ref)}/actions/runs?${query.toString()}`,
  );
  if (!result.ok) return result;
  const runs = Array.isArray(result.body.workflow_runs) ? result.body.workflow_runs : [];
  return {
    ok: true,
    runs: runs.map((run) => {
      const snapshot = classifyWorkflowRun(run);
      return {
        runId: typeof run.id === "number" ? run.id : 0,
        workflowName: snapshot.workflowName,
        completed: snapshot.completed,
        runStatus: snapshot.runStatus,
        conclusion: snapshot.conclusion,
        headSha: snapshot.headSha,
        htmlUrl: typeof run.html_url === "string" ? run.html_url : null,
      };
    }),
  };
}

export type CommitCompareStatus = "identical" | "ahead" | "behind" | "diverged";
export type CommitCompareResult = { ok: true; status: CommitCompareStatus } | GitHubFetchFailure;

/**
 * `GET /repos/{o}/{r}/compare/{base}...{head}`. `status` is relative to
 * `base`: `identical` or `ahead` means `base` is an ancestor of (or equal
 * to) `head`, i.e. `head`'s history contains `base`'s commit.
 */
export async function compareCommits(input: {
  ref: WorkflowRunRepoRef;
  base: string;
  head: string;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<CommitCompareResult> {
  const getJson = createGitHubJsonGetter({
    token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs, userAgent: "microvac-watch-plan",
  });
  const result = await getJson<{ status?: string }>(
    `${gitHubRepoApiPath(input.ref)}/compare/${encodeURIComponent(input.base)}...${encodeURIComponent(input.head)}`,
  );
  if (!result.ok) return result;
  const status = result.body.status;
  if (status !== "identical" && status !== "ahead" && status !== "behind" && status !== "diverged") {
    return { ok: false, reason: "github_error" };
  }
  return { ok: true, status };
}

/** Whether `status` (from `compareCommits({ base, head })`) means `head` contains `base`'s commit. */
export function compareContainsBase(status: CommitCompareStatus): boolean {
  return status === "identical" || status === "ahead";
}

export type WorkflowOnShaResolution =
  | { outcome: "found"; run: WorkflowRunListItem; followedFromCancelled: boolean }
  | { outcome: "not_appeared" }
  | { outcome: "cancelled_no_successor" };

export type WorkflowOnShaResolveResult = ({ ok: true } & WorkflowOnShaResolution) | GitHubFetchFailure;

/**
 * Finds the run of workflow `workflowName` whose head is `headSha` on
 * `branch`. A run cancelled by concurrency is followed to the newest run of
 * the same workflow on the branch whose head commit contains `headSha`
 * (GitHub compare); none found that way is a definitive failure, not a
 * pending retry (ADR 0037 / grill-notes-watch-plan.md round 3 and 4).
 */
export async function resolveWorkflowOnSha(input: {
  ref: WorkflowRunRepoRef;
  branch: string;
  workflowName: string;
  headSha: string;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<WorkflowOnShaResolveResult> {
  const direct = await listWorkflowRuns({
    ref: input.ref, branch: input.branch, headSha: input.headSha, token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs,
  });
  if (!direct.ok) return direct;
  const directMatches = direct.runs
    .filter((run) => run.workflowName === input.workflowName)
    .sort((a, b) => b.runId - a.runId);
  const latestDirect = directMatches[0] ?? null;
  if (!latestDirect) return { ok: true, outcome: "not_appeared" };
  if (!(latestDirect.completed && latestDirect.conclusion === "cancelled")) {
    return { ok: true, outcome: "found", run: latestDirect, followedFromCancelled: false };
  }

  // Cancelled (likely by concurrency): look at the newest runs of the same
  // workflow on the branch and follow the first whose head contains ours.
  const branchRuns = await listWorkflowRuns({
    ref: input.ref, branch: input.branch, token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs,
  });
  if (!branchRuns.ok) return branchRuns;
  const candidates = branchRuns.runs
    .filter((run) => run.workflowName === input.workflowName && run.headSha && run.headSha !== input.headSha)
    .sort((a, b) => b.runId - a.runId);
  for (const candidate of candidates) {
    const compare = await compareCommits({
      ref: input.ref, base: input.headSha, head: candidate.headSha!, token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs,
    });
    if (!compare.ok) return compare;
    if (compareContainsBase(compare.status)) return { ok: true, outcome: "found", run: candidate, followedFromCancelled: true };
  }
  return { ok: true, outcome: "cancelled_no_successor" };
}
