/**
 * Server-side finalization of a terminal issue's workspace when no run will
 * record it (a hot-restart-adopted run, or a blocker left pending finalize past
 * the dependency-wake grace period).
 *
 * Only a local, isolated git worktree has a finalizer the server can run on its
 * own: the managed branch check the run finalizer applies. Plugin, remote and
 * shared workspaces keep their own protocols. The caller chooses what such a
 * workspace means: `unsupportedWorkspace: "skip"` records nothing (adopted-run
 * recovery does not claim a finalizer it does not own), `"fail"` records a
 * `failed` operation (the dependency backstop surfaces the anomaly). A check
 * that does not pass always records `failed`. A `succeeded` operation is written
 * only when that check passed, so the dependency barrier never opens on a
 * finalization that did not happen.
 *
 * A failed finalize is not retried here: the latest failed operation is the
 * anomaly, and callers key their follow-up (wake, activity) on its id.
 */
import { and, desc, eq } from "drizzle-orm";
import { executionWorkspaces, issues, workspaceOperations, type Db } from "@paperclipai/db";
import {
  formatManagedGitWorktreeBranchInspection,
  inspectManagedGitWorktreeBranch,
} from "./workspace-runtime.js";
import { workspaceOperationService } from "./workspace-operations.js";

export type TerminalIssueWorkspaceFinalization =
  | { outcome: "succeeded"; operationId: string }
  | { outcome: "failed"; operationId: string; reason: string }
  | { outcome: "skipped"; reason: "not_terminal" | "no_workspace" | "already_finalized" | "in_flight" | "unsupported_workspace" };

type FinalizationInput = {
  companyId: string;
  issueId: string;
  heartbeatRunId: string | null;
  owningService: string;
  unsupportedWorkspace: "skip" | "fail";
};

const TERMINAL_STATUSES = new Set(["done", "cancelled"]);
const inFlight = new Map<string, Promise<TerminalIssueWorkspaceFinalization>>();

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function finalizeTerminalIssueWorkspace(db: Db, input: FinalizationInput): Promise<TerminalIssueWorkspaceFinalization> {
  // Concurrent callers for one issue share one attempt (and one operation row).
  const key = `${input.companyId}:${input.issueId}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const attempt = finalizeOnce(db, input).finally(() => inFlight.delete(key));
  inFlight.set(key, attempt);
  return attempt;
}

async function finalizeOnce(db: Db, input: FinalizationInput): Promise<TerminalIssueWorkspaceFinalization> {
  const [issue] = await db.select({ status: issues.status, executionWorkspaceId: issues.executionWorkspaceId })
    .from(issues).where(and(eq(issues.id, input.issueId), eq(issues.companyId, input.companyId))).limit(1);
  if (!issue || !TERMINAL_STATUSES.has(issue.status)) return { outcome: "skipped", reason: "not_terminal" };
  if (!issue.executionWorkspaceId) return { outcome: "skipped", reason: "no_workspace" };

  const [latest] = await db.select({
    id: workspaceOperations.id, phase: workspaceOperations.phase, status: workspaceOperations.status,
    stderrExcerpt: workspaceOperations.stderrExcerpt,
  }).from(workspaceOperations).where(and(
    eq(workspaceOperations.companyId, input.companyId),
    eq(workspaceOperations.executionWorkspaceId, issue.executionWorkspaceId),
    eq(workspaceOperations.issueId, input.issueId),
  )).orderBy(desc(workspaceOperations.startedAt)).limit(1);
  if (latest?.phase === "workspace_finalize") {
    if (latest.status === "succeeded") return { outcome: "skipped", reason: "already_finalized" };
    if (latest.status === "failed") {
      return { outcome: "failed", operationId: latest.id, reason: nonEmpty(latest.stderrExcerpt) ?? "workspace_finalize_failed" };
    }
    return { outcome: "skipped", reason: "in_flight" };
  }

  const [workspace] = await db.select().from(executionWorkspaces).where(and(
    eq(executionWorkspaces.id, issue.executionWorkspaceId),
    eq(executionWorkspaces.companyId, input.companyId),
  )).limit(1);
  const worktreePath = nonEmpty(workspace?.providerRef) ?? nonEmpty(workspace?.cwd);
  const branchName = nonEmpty(workspace?.branchName);
  const localGitWorktree = workspace?.mode === "isolated_workspace" && workspace.strategyType === "git_worktree"
    && workspace.providerType === "git_worktree" && workspace.sourceIssueId === input.issueId;
  const unsupportedReason = !workspace ? "execution workspace not found"
    : !localGitWorktree ? `no server-side finalizer for ${workspace.providerType}/${workspace.strategyType} workspace`
      : !worktreePath || !branchName ? "worktree path or branch name is not recorded" : null;
  if (unsupportedReason && input.unsupportedWorkspace === "skip") return { outcome: "skipped", reason: "unsupported_workspace" };

  const recorder = workspaceOperationService(db).createRecorder({
    companyId: input.companyId, heartbeatRunId: input.heartbeatRunId,
    executionWorkspaceId: issue.executionWorkspaceId, issueId: input.issueId,
  });
  let reason = unsupportedReason ?? "unknown branch mismatch";
  const operation = await recorder.recordOperation({
    phase: "workspace_finalize",
    cwd: worktreePath,
    metadata: { owningService: input.owningService },
    run: async () => {
      if (unsupportedReason) {
        return { status: "failed", stderr: `Workspace finalization unavailable: ${unsupportedReason}\n` };
      }
      const inspection = await inspectManagedGitWorktreeBranch({ worktreePath: worktreePath!, expectedBranchName: branchName });
      const managedGitWorktreeBranch = formatManagedGitWorktreeBranchInspection(inspection);
      if (inspection.valid) return { status: "succeeded", metadata: { managedGitWorktreeBranch } };
      reason = inspection.reason ?? reason;
      return { status: "failed", stderr: `Managed git worktree branch check failed: ${reason}\n`,
        metadata: { managedGitWorktreeBranch } };
    },
  });
  return operation.status === "succeeded"
    ? { outcome: "succeeded", operationId: operation.id }
    : { outcome: "failed", operationId: operation.id, reason };
}
