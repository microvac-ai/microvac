// Microvac probe monitors (docs/microvac/probe-monitors.md): read one GitHub
// Actions run for a `github_workflow_run` monitor. Reuses the PR CI monitor's
// GitHub GET helper, so errors map to the same reasons.

import type { GitHubWorkflowRunRef } from "@paperclipai/shared";
import { createGitHubJsonGetter, gitHubRepoApiPath, type GitHubFetchFailure, type PrCiFetch } from "@microvac/plugin-pr-ci-monitor";

/** Subset of `GET /repos/{o}/{r}/actions/runs/{id}`. */
export interface GitHubWorkflowRunFixture {
  id?: number;
  name?: string | null;
  display_title?: string | null;
  status?: string | null;
  conclusion?: string | null;
  head_sha?: string | null;
  head_branch?: string | null;
  run_attempt?: number | null;
  html_url?: string | null;
  repository?: { private?: boolean | null } | null;
}

export interface WorkflowRunSnapshot {
  completed: boolean;
  /** `queued`, `in_progress`, `waiting`, `requested`, `pending` or `completed`. */
  runStatus: string;
  /** Set when completed: `success`, `failure`, `cancelled`, `skipped`, `timed_out`, ... */
  conclusion: string | null;
  workflowName: string | null;
  headSha: string | null;
  headBranch: string | null;
  runAttempt: number | null;
  isPrivate: boolean | null;
}

export type WorkflowRunFetchResult = ({ ok: true } & WorkflowRunSnapshot) | GitHubFetchFailure;

export function classifyWorkflowRun(run: GitHubWorkflowRunFixture): WorkflowRunSnapshot {
  const runStatus = typeof run.status === "string" && run.status ? run.status : "unknown";
  const completed = runStatus === "completed";
  return {
    completed,
    runStatus,
    conclusion: completed ? (run.conclusion ?? "unknown") : null,
    workflowName: run.name ?? null,
    headSha: typeof run.head_sha === "string" && /^[0-9a-f]{7,64}$/i.test(run.head_sha) ? run.head_sha : null,
    headBranch: run.head_branch ?? null,
    runAttempt: typeof run.run_attempt === "number" ? run.run_attempt : null,
    isPrivate: typeof run.repository?.private === "boolean" ? run.repository.private : null,
  };
}

export async function fetchWorkflowRun(input: {
  ref: Pick<GitHubWorkflowRunRef, "owner" | "repo" | "runId">;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<WorkflowRunFetchResult> {
  const getJson = createGitHubJsonGetter({
    token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs, userAgent: "microvac-probe-monitor",
  });
  const run = await getJson<GitHubWorkflowRunFixture>(`${gitHubRepoApiPath(input.ref)}/actions/runs/${input.ref.runId}`);
  if (!run.ok) return run;
  if (!run.body || typeof run.body !== "object") return { ok: false, reason: "github_error" };
  return { ok: true, ...classifyWorkflowRun(run.body) };
}
