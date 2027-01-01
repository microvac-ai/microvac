import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { randomUUID } from "node:crypto";
import { unprocessable } from "../../errors.js";
import { substituteDefaultWatchPlanTemplate } from "../../microvac/watch-plan/port.js";
import {
  applyIssueExecutionPolicyTransition,
  normalizeIssueExecutionPolicy,
  normalizeStoredIssueExecutionPolicy,
} from "../../services/issue-execution-policy.js";
import {
  applyActorMonitorScheduledBy,
  assertCanManageIssueMonitor,
  composeIssueMonitorPolicy,
  monitorPoliciesEqual,
} from "../../services/issue-monitors.js";
import type { NormalizedExecutionPolicy } from "./execution-participants.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";

type Policy = NormalizedExecutionPolicy | null;
type Transition = ReturnType<typeof applyIssueExecutionPolicyTransition>;

export type PolicyChange = {
  previous: Policy;
  /** The policy before its monitor is composed for the save. */
  next: Policy;
  monitorChanged: boolean;
  /** The policy to save. */
  composed: Policy;
};

export type StageOutcome = {
  decision: (NonNullable<Transition["decision"]> & { id: string }) | null;
  /** The review workflow itself chooses the assignee. */
  controlsAssignment: boolean;
  changesExecutionState: boolean;
  /** The finish report of the native run writes the final status later. */
  deferredApproval: boolean;
};

/** Reads the requested execution policy and checks the right to manage its monitor. */
export async function planPolicyChange(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest): Promise<PolicyChange> {
  const { req, body, existing, fields, assigneeAgentId } = update;
  const requested = body.executionPolicy !== undefined;
  const previous = normalizeStoredIssueExecutionPolicy(existing.executionPolicy ?? null);
  if (requested) fields.executionPolicy = await resolveRequestedPolicy(deps, update, previous);
  const next: Policy = fields.executionPolicy !== undefined ? fields.executionPolicy : previous;
  if (assigneeAgentId !== undefined) fields.assigneeAgentId = assigneeAgentId;
  const monitorChanged = monitorPoliciesEqual(previous, next) === false;
  const changesMonitor = requested && monitorChanged;
  await assertCanManageIssueMonitor(deps.access, req, existing.companyId, existing.assigneeAgentId, changesMonitor);
  if (!changesMonitor) return { previous, next, monitorChanged, composed: next };
  const composed = composeMonitor(update, next);
  fields.executionPolicy = composed;
  return { previous, next, monitorChanged, composed };
}

/**
 * MON-1902: substitution below arms a watch plan (a DB write) as a
 * side effect of a plain monitor-pr request. Gate on monitor-manage
 * authorization for the *requested* policy before calling it, so an
 * actor who cannot manage this issue's monitor never causes that
 * write, even though the later, authoritative assertCanManageIssueMonitor
 * call (after substitution) still re-checks the substituted policy.
 *
 * The substitution below reads the project's CURRENT default watch
 * plan template, not just the request body: it can still write even
 * when the requested policy is textually identical to the previous
 * one, if a default template appeared or changed on the project
 * between the previous PATCH and this one (security review on PR #435).
 * So the pre-check must not be skipped merely because
 * monitorPoliciesEqual is true: force it whenever the requested policy
 * is one substituteDefaultWatchPlanTemplate can act on at all (a plain
 * github_pr_checks monitor on a project), in addition to the "policy
 * actually changed" case.
 */
async function resolveRequestedPolicy(
  { access, db }: UpdateIssueRouteDeps,
  { req, body, existing, actor }: IssueUpdateRequest,
  previous: Policy,
) {
  const policy = applyActorMonitorScheduledBy(normalizeIssueExecutionPolicy(body.executionPolicy), actor.actorType);
  const maySubstitute = policy?.monitor?.kind === GITHUB_PR_CHECKS_MONITOR_KIND && !!existing.projectId;
  await assertCanManageIssueMonitor(
    access,
    req,
    existing.companyId,
    existing.assigneeAgentId,
    maySubstitute || monitorPoliciesEqual(previous, policy) === false,
  );
  // MON-1815 (ADR 0037 "Templates"): a plain monitor-pr arm on a
  // project with a default watch plan template is substituted
  // server-side for that template's watch_plan monitor. Every other
  // policy (no monitor, a different kind, no default template) is
  // returned unchanged.
  return substituteDefaultWatchPlanTemplate(db, {
    companyId: existing.companyId,
    projectId: existing.projectId,
    issueId: existing.id,
    policy,
  });
}

/**
 * Shared with the create, child-create and decomposition routes and
 * prepareIssueMonitorUpdate (server/src/services/issue-monitors.ts):
 * same CI-guard decision, single nextCheckAt capture, clone
 * compatibility and agent external-monitor limits applied to the same
 * consumed snapshot, so this PATCH entry point cannot diverge from the
 * others (MON-1897). Runs on the policy produced by the template
 * substitution above, not the raw request body, so the guard and
 * normalization see exactly what is about to be persisted.
 */
function composeMonitor({ req }: IssueUpdateRequest, next: Policy): Policy {
  const { monitor } = composeIssueMonitorPolicy(next?.monitor ?? null, req.actor);
  return monitor ? { ...(next as NormalizedExecutionPolicy), monitor } : next;
}

/** Moves the task through its review stages and adds the result to the columns to write. */
export function applyStageTransition(
  deps: UpdateIssueRouteDeps,
  update: IssueUpdateRequest,
  policy: PolicyChange,
): StageOutcome {
  const { body, fields } = update;
  const transition = readTransition(update, policy);
  const decision = transition.decision ? { ...transition.decision, id: randomUUID() } : null;
  if (decision) recordDecisionId(transition, decision.id);
  if (body.expectedExecutionPolicy !== undefined) assertKeepsStatusAndOwner(update, transition);
  Object.assign(fields, transition.patch);
  return {
    decision,
    controlsAssignment: Boolean(transition.workflowControlledAssignment),
    changesExecutionState: transition.patch.executionState !== undefined,
    deferredApproval: deferNativeApproval(deps, update, transition),
  };
}

function readTransition(update: IssueUpdateRequest, policy: PolicyChange): Transition {
  const { req, body, existing, fields, actor, assigneeAgentId, commentBody } = update;
  if (body.expectedStatusVersion !== undefined) return { patch: {} };
  return applyIssueExecutionPolicyTransition({
    issue: existing,
    policy: policy.composed,
    previousPolicy: policy.previous,
    requestedStatus: typeof fields.status === "string" ? fields.status : undefined,
    requestedAssigneePatch: { assigneeAgentId, assigneeUserId: body.assigneeUserId },
    actor: {
      agentId: actor.agentId ?? null,
      userId: actor.actorType === "user" ? actor.actorId : null,
    },
    allowBoardOverride: req.actor.type === "board" && req.actor.source !== "mcp_oauth",
    commentBody,
    reviewRequest: body.reviewRequest,
    monitorExplicitlyUpdated: body.executionPolicy !== undefined && policy.monitorChanged,
  });
}

function recordDecisionId({ patch }: Transition, decisionId: string) {
  const state = patch.executionState;
  if (!state || typeof state !== "object") {
    throw new Error("Execution policy decision patch is missing executionState");
  }
  patch.executionState = { ...state, lastDecisionId: decisionId };
}

function assertKeepsStatusAndOwner({ existing }: IssueUpdateRequest, { patch }: Transition) {
  const changes = (["status", "assigneeAgentId", "assigneeUserId"] as const).some(
    (key) => patch[key] !== undefined && patch[key] !== existing[key],
  );
  if (changes) throw unprocessable("Snapshot-guarded policy updates cannot change task status or ownership");
}

/**
 * Only the final stage's approval is deferred. Anything else this
 * request would do (an intermediate approval that hands the task to the
 * next participant, or no decision at all) keeps the ordinary refusal.
 */
function deferNativeApproval(
  { nativeRunStatusReportedByFinish }: UpdateIssueRouteDeps,
  { body, existing, fields, nativeStageApproval }: IssueUpdateRequest,
  { decision, patch }: Transition,
) {
  if (nativeStageApproval !== "defer_final_status") return false;
  const keepsAssignee = patch.assigneeAgentId === undefined || patch.assigneeAgentId === existing.assigneeAgentId;
  const finalApproval =
    decision?.outcome === "approved" &&
    fields.status === "done" &&
    keepsAssignee &&
    patch.assigneeUserId === undefined;
  if (!finalApproval) throw nativeRunStatusReportedByFinish(body.status);
  delete fields.status;
  return true;
}
