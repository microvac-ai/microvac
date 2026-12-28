import { and, eq } from "drizzle-orm";
import { heartbeatRuns } from "@paperclipai/db";
import { isUuidLike } from "@paperclipai/shared";
import { parseObject } from "../../adapters/utils.js";
import { conflict } from "../../errors.js";
import {
  buildExecutionWorkspaceAdapterConfig,
  parseIssueExecutionWorkspaceSettings,
  parseProjectExecutionWorkspacePolicy,
} from "../../services/execution-workspace-policy.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import type { ActiveRecoveryAction, LockedIssue } from "./recovery-route-deps.js";

type BaseRef = NonNullable<RecoveryResolveContext["body"]["workspaceBaseRef"]>;

/** Returns the workspace settings that replace the base branch that Git could not resolve. */
export async function repairWorkspaceBranch(context: RecoveryResolveContext, active: ActiveRecoveryAction) {
  const { lockedIssue, body: { workspaceBaseRef } } = context;
  if (!workspaceBaseRef) return undefined;
  const currentSettings = parseObject(lockedIssue.executionWorkspaceSettings);
  const failedRun = await loadFailedRun(context, active);
  if (!actionMatchesTask(lockedIssue, active)
    || !runMatchesTask(lockedIssue, failedRun)
    || !failureMatchesRequest(failedRun, parseObject(currentSettings.workspaceStrategy), workspaceBaseRef)) {
    throw conflict("This branch repair no longer matches the task. Refresh before retrying.");
  }
  const strategy = await effectiveGitStrategy(context, currentSettings);
  if (strategy.type !== "git_worktree" || namesAnotherBaseRef(strategy, workspaceBaseRef)) {
    throw conflict("The workspace configuration changed. Refresh before repairing its branch.");
  }
  return { ...currentSettings, workspaceStrategy: { ...strategy, baseRef: workspaceBaseRef.branch } };
}

async function loadFailedRun({ tx, lockedIssue }: RecoveryResolveContext, active: ActiveRecoveryAction) {
  const sourceRunId = active.evidence.latestRunId;
  if (typeof sourceRunId !== "string" || !isUuidLike(sourceRunId)) throw conflict("The failed run is unavailable. Refresh the task before repairing its branch.");
  const rows = await tx.select({ contextSnapshot: heartbeatRuns.contextSnapshot, resultJson: heartbeatRuns.resultJson,
    agentId: heartbeatRuns.agentId, errorCode: heartbeatRuns.errorCode }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, lockedIssue.companyId),
    eq(heartbeatRuns.id, sourceRunId),
  ));
  return rows.at(0);
}

type FailedRun = Awaited<ReturnType<typeof loadFailedRun>>;

function actionMatchesTask(issue: LockedIssue, active: ActiveRecoveryAction) {
  return issue.status === "blocked" && active.status === "active"
    && active.cause === "configuration_incomplete"
    && active.returnOwnerAgentId === issue.assigneeAgentId;
}

function runMatchesTask(issue: LockedIssue, run: FailedRun) {
  const snapshot = parseObject(run?.contextSnapshot);
  return Boolean(issue.assigneeAgentId) && run?.agentId === issue.assigneeAgentId
    && snapshot.issueId === issue.id
    && (snapshot.projectId ?? null) === (issue.projectId ?? null);
}

function failureMatchesRequest(run: FailedRun, strategy: Record<string, unknown>, requested: BaseRef) {
  const failure = parseObject(parseObject(run?.resultJson).configurationIncomplete);
  return (!strategy.type || strategy.type === "git_worktree")
    && run?.errorCode === "configuration_incomplete" && failure.reason === "workspace_base_ref_unresolved"
    && failure.requestedRef === requested.requestedRef
    && !namesAnotherBaseRef(strategy, requested)
    && requested.branch !== requested.requestedRef;
}

function namesAnotherBaseRef(strategy: Record<string, unknown>, requested: BaseRef) {
  return typeof strategy.baseRef === "string" && strategy.baseRef.trim() !== ""
    && strategy.baseRef !== requested.requestedRef;
}

/**
 * Materialize the currently effective strategy before adding a task override,
 * so agent defaults retain their setup and workspace layout.
 */
async function effectiveGitStrategy(
  { deps, lockedIssue }: RecoveryResolveContext,
  currentSettings: Record<string, unknown>,
) {
  const owner = await deps.agentsSvc.getById(lockedIssue.assigneeAgentId!);
  const project = lockedIssue.projectId ? await deps.projectsSvc.getById(lockedIssue.projectId) : null;
  const strategy = parseObject(buildExecutionWorkspaceAdapterConfig({
    agentConfig: parseObject(owner?.adapterConfig),
    projectPolicy: parseProjectExecutionWorkspacePolicy(project?.executionWorkspacePolicy),
    issueSettings: parseIssueExecutionWorkspaceSettings(currentSettings),
    mode: "isolated_workspace", legacyUseProjectWorkspace: null,
  }).workspaceStrategy);
  // This failure is emitted only by Git worktree preparation. With no
  // strategy object, the runtime used its default Git worktree strategy.
  if (!strategy.type) strategy.type = "git_worktree";
  return strategy;
}
