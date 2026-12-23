import { GITHUB_PR_CHECKS_MONITOR_KIND, issueExecutionMonitorPolicySchema, PROVIDER_QUOTA_MONITOR_SERVICE_NAME } from "@paperclipai/shared";

export const AGENT_EXTERNAL_MONITOR_MIN_INTERVAL_MS = 60 * 60_000;
export const AGENT_EXTERNAL_MONITOR_DEFAULT_MAX_ATTEMPTS = 4;

export function applyAgentExternalMonitorLimits<T extends { kind?: string | null; serviceName?: string | null; nextCheckAt: string; timeoutAt?: string | null; maxAttempts?: number | null }>(
  monitor: T,
  now: Date,
) {
  if (monitor.serviceName === PROVIDER_QUOTA_MONITOR_SERVICE_NAME ||
      (monitor.kind != null && monitor.kind !== "external_service")) return monitor;
  const minimumNextCheckAt = now.getTime() + AGENT_EXTERNAL_MONITOR_MIN_INTERVAL_MS;
  const originalNextCheckAt = Date.parse(monitor.nextCheckAt);
  const clampShiftMs = Math.max(0, minimumNextCheckAt - originalNextCheckAt);
  return {
    ...monitor,
    nextCheckAt: clampShiftMs > 0 ? new Date(minimumNextCheckAt).toISOString() : monitor.nextCheckAt,
    // Shifting only nextCheckAt forward could strand an already-configured timeoutAt
    // behind it, making the result fail the nextCheckAt < timeoutAt invariant below.
    // Shift timeoutAt by the same clamp so a valid caller-supplied window stays valid.
    ...(clampShiftMs > 0 && monitor.timeoutAt
      ? { timeoutAt: new Date(Date.parse(monitor.timeoutAt) + clampShiftMs).toISOString() }
      : {}),
    maxAttempts: monitor.maxAttempts ?? AGENT_EXTERNAL_MONITOR_DEFAULT_MAX_ATTEMPTS,
  };
}
import type { issues } from "@paperclipai/db";
import { z } from "zod";
import { forbidden, unprocessable } from "../errors.js";
import { getMonitorKindDefinition } from "../microvac/monitor-registry.js";
import { runIssueMonitorPolicyGuards } from "../microvac/issue-monitor-policy-guard.js";
import type { accessService } from "./access.js";
import { authorizationDeniedDetails, type AuthorizationActor } from "./authorization.js";
import { applyIssueMonitorPolicyTransition, normalizeIssueExecutionPolicy, normalizeStoredIssueExecutionPolicy, parseIssueExecutionState, redactIssueMonitorExternalRef, setIssueExecutionPolicyMonitorScheduledBy } from "./issue-execution-policy.js";

type NormalizedExecutionPolicy = ReturnType<typeof normalizeIssueExecutionPolicy>;

export function monitorPoliciesEqual(
  left: NormalizedExecutionPolicy | null,
  right: NormalizedExecutionPolicy | null,
) {
  return (
    JSON.stringify(left?.monitor ?? null) ===
    JSON.stringify(right?.monitor ?? null)
  );
}

export function applyActorMonitorScheduledBy(
  policy: NormalizedExecutionPolicy | null,
  actorType: "agent" | "user",
) {
  return setIssueExecutionPolicyMonitorScheduledBy(
    policy,
    actorType === "user" ? "board" : "assignee",
  );
}

/**
 * Refuses arming a monitor kind the core dispatch registry does not currently
 * have a definition for (MON-1846, ADR 0032): its plugin is disabled, or was
 * never registered. Call this before `prepareIssueMonitorUpdate` on every new
 * arm attempt; an already-armed monitor row is untouched by this check, it
 * only blocks setting a *new* one (`services/native-runtime/paperclip-runner-tool-authority.ts`,
 * `set_task_monitor`).
 */
export function assertMonitorKindAvailable(kind: string | null | undefined): void {
  if (!kind) return;
  if (!getMonitorKindDefinition(kind)) {
    throw unprocessable(`Monitor kind "${kind}" is not available right now (its plugin may be disabled)`);
  }
}

type SelfWakeMonitor = { recoveryPolicy?: string | null; serviceName?: string | null; scheduledBy?: string | null };

function isSelfWakeMonitor(monitor: SelfWakeMonitor | null) {
  return !monitor || ((monitor.recoveryPolicy ?? "wake_owner") === "wake_owner"
    && monitor.serviceName !== PROVIDER_QUOTA_MONITOR_SERVICE_NAME
    && (monitor.scheduledBy ?? "assignee") === "assignee");
}

export async function assertCanManageIssueMonitor(
  accessSvc: Pick<ReturnType<typeof accessService>, "decide">,
  req: { actor: AuthorizationActor },
  companyId: string,
  assigneeAgentId: string | null,
  monitorChanged: boolean,
  ownTask?: { monitor: SelfWakeMonitor | null; existing: SelfWakeMonitor | null },
) {
  if (!monitorChanged) return;
  if (req.actor.type === "board") return;
  const isAssignee =
    req.actor.type === "agent" &&
    !!req.actor.agentId &&
    req.actor.agentId === assigneeAgentId;
  const runtimeDecision = await accessSvc.decide({
    actor: req.actor,
    action: "runtime:manage",
    resource: { type: "company", companyId },
  });
  const ownTaskSelfWake =
    ownTask &&
    isAssignee &&
    runtimeDecision.reason === "deny_low_trust_boundary" &&
    isSelfWakeMonitor(ownTask.monitor) &&
    isSelfWakeMonitor(ownTask.existing);
  if (!runtimeDecision.allowed && !ownTaskSelfWake) {
    throw forbidden(
      runtimeDecision.explanation,
      authorizationDeniedDetails(runtimeDecision),
    );
  }
  if (isAssignee) return;
  throw forbidden(
    "Only the assignee agent or a board user can manage issue monitors",
  );
}

export function summarizeIssueMonitor(
  issue: {
    monitorNextCheckAt?: Date | null;
    monitorLastTriggeredAt?: Date | null;
    monitorAttemptCount?: number | null;
    monitorNotes?: string | null;
    monitorScheduledBy?: string | null;
    executionState?: unknown;
  },
  policy: NormalizedExecutionPolicy | null,
) {
  const state = parseIssueExecutionState(issue.executionState);
  return {
    nextCheckAt:
      issue.monitorNextCheckAt?.toISOString() ??
      policy?.monitor?.nextCheckAt ??
      null,
    lastTriggeredAt:
      issue.monitorLastTriggeredAt?.toISOString() ??
      state?.monitor?.lastTriggeredAt ??
      null,
    attemptCount:
      issue.monitorAttemptCount ?? state?.monitor?.attemptCount ?? 0,
    notes:
      policy?.monitor?.notes ??
      issue.monitorNotes ??
      state?.monitor?.notes ??
      null,
    scheduledBy:
      issue.monitorScheduledBy ??
      policy?.monitor?.scheduledBy ??
      state?.monitor?.scheduledBy ??
      null,
    kind: policy?.monitor?.kind ?? state?.monitor?.kind ?? null,
    serviceName:
      policy?.monitor?.serviceName ?? state?.monitor?.serviceName ?? null,
    externalRef: redactIssueMonitorExternalRef(
      policy?.monitor?.externalRef ?? state?.monitor?.externalRef ?? null,
      policy?.monitor?.kind ?? state?.monitor?.kind ?? null,
    ),
    timeoutAt: policy?.monitor?.timeoutAt ?? state?.monitor?.timeoutAt ?? null,
    maxAttempts:
      policy?.monitor?.maxAttempts ?? state?.monitor?.maxAttempts ?? null,
    recoveryPolicy:
      policy?.monitor?.recoveryPolicy ?? state?.monitor?.recoveryPolicy ?? null,
    status: state?.monitor?.status ?? (policy?.monitor ? "scheduled" : null),
    clearReason: state?.monitor?.clearReason ?? null,
  };
}

export const setTaskMonitorSchema = z.object({
  taskId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(1).max(240),
  monitor: issueExecutionMonitorPolicySchema.omit({ scheduledBy: true }).extend({
    notes: z.string().trim().min(1).max(500),
  }).strict().refine(monitor => monitor.serviceName !== PROVIDER_QUOTA_MONITOR_SERVICE_NAME, {
    message: "This serviceName is reserved for server-owned quota recovery; use a different service name for an ordinary task check",
    path: ["serviceName"],
  }).nullable(),
}).strict();

/**
 * Shared composition for the child-creation HTTP route and
 * `prepareIssueMonitorUpdate`: a single snapshot-then-validate sequence so
 * both entry points apply the exact same CI-guard decision, clone
 * compatibility and agent external-monitor limits to the same consumed
 * values, rather than each reimplementing it.
 *
 * `nextCheckAt` is read exactly once, into `capturedNextCheckAt`, before any
 * other field on `monitor` is touched. The expiry rejection is decided from
 * that single captured value, never from a second read of
 * `monitor.nextCheckAt` — so a `monitor` whose `nextCheckAt` is implemented as
 * a getter (dynamic, or mutated between calls) cannot pass validation on one
 * value and have a different value persisted (MON-1961/MON-1963). The
 * captured value is pinned back onto the clone, so `structuredClone` (which
 * evaluates every getter while cloning) cannot reintroduce a second,
 * differing read of `nextCheckAt` after validation. Order matters and must
 * not change: the captured-nextCheckAt expiry check, then the real dynamic CI
 * guard, then agent limits, then the timeoutAt/nextCheckAt invariant. Returns
 * the cloned actor too: downstream code must consume it, not the original, so
 * a changing getter cannot diverge between the decision made here and any
 * later use of the same values.
 */
export function composeIssueMonitorPolicy<
  T extends { kind?: string | null; serviceName?: string | null; nextCheckAt: string; timeoutAt?: string | null; maxAttempts?: number | null },
>(
  monitor: T | null | undefined,
  actor: AuthorizationActor,
  now = new Date(),
): { monitor: T | null; actor: AuthorizationActor } {
  const capturedNextCheckAt = monitor?.nextCheckAt;
  if (monitor && Date.parse(capturedNextCheckAt!) <= now.getTime()) {
    throw unprocessable("Monitor nextCheckAt must be in the future");
  }
  let composedMonitor: T | null = monitor
    ? { ...structuredClone(monitor), nextCheckAt: capturedNextCheckAt! }
    : null;
  // MON-1852: refuse arming a *new* `github_pr_checks` monitor while
  // `@microvac/plugin-pr-ci-monitor` is disabled, with a readable 422
  // instead of silently storing a row that can never progress. Scoped to
  // this one kind: the probe monitor kinds (MON-1846, ADR 0032) keep their
  // existing behavior here, since some callers (dynamic CI-guard policy
  // tests, for example) unregister/register those for unrelated reasons and
  // must not trip this check. An already-armed `github_pr_checks` monitor is
  // untouched, because callers only reach this function when the monitor
  // actually changed (see `monitorChanged` in the PATCH route).
  if (composedMonitor?.kind === GITHUB_PR_CHECKS_MONITOR_KIND) {
    assertMonitorKindAvailable(composedMonitor.kind);
  }
  // `actor` (typically `req.actor`) may carry an in-place memoization cache
  // of in-flight authorization promises (see
  // `__responsibleUserSnapshotMemo` in authorization.ts), attached by an
  // earlier authorization call sharing the same actor reference within this
  // request. That cache is a non-cloneable Promise map and is request-scoped
  // bookkeeping, not actor identity: strip it before structuredClone, the
  // same way authorization.ts does when it hands the actor to another
  // context (`{ ...actor, __responsibleUserSnapshotMemo: undefined }`).
  const { __responsibleUserSnapshotMemo: _discardedMemo, ...actorForClone } =
    actor as AuthorizationActor & { __responsibleUserSnapshotMemo?: unknown };
  const composedActor = structuredClone(actorForClone) as AuthorizationActor;
  runIssueMonitorPolicyGuards(composedActor, composedMonitor);
  if (composedMonitor && composedActor.type === "agent" &&
      composedMonitor.serviceName !== PROVIDER_QUOTA_MONITOR_SERVICE_NAME &&
      (composedMonitor.kind == null || composedMonitor.kind === "external_service")) {
    composedMonitor = applyAgentExternalMonitorLimits(composedMonitor, now);
  }
  if (composedMonitor?.timeoutAt && Date.parse(composedMonitor.timeoutAt) <= Date.parse(composedMonitor.nextCheckAt)) {
    throw unprocessable("Monitor timeoutAt must be later than nextCheckAt");
  }
  return { monitor: composedMonitor, actor: composedActor };
}

/** Caller holds the issue lock; merge only monitor state, never review policy. */
export function prepareIssueMonitorUpdate(
  issue: typeof issues.$inferSelect,
  monitor: z.infer<typeof setTaskMonitorSchema>["monitor"],
  actor: AuthorizationActor,
  now = new Date(),
) {
  const composed = composeIssueMonitorPolicy(monitor, actor, now);
  monitor = composed.monitor;
  actor = composed.actor;
  const previousPolicy = normalizeStoredIssueExecutionPolicy(issue.executionPolicy);
  const policy = applyActorMonitorScheduledBy(normalizeIssueExecutionPolicy({
    ...previousPolicy, monitor,
  }), actor.type === "board" ? "user" : "agent");
  const transition = applyIssueMonitorPolicyTransition({
    issue, policy, previousPolicy, requestedAssigneePatch: {},
    actor: { agentId: actor.agentId ?? null, userId: actor.userId ?? null },
    monitorExplicitlyUpdated: true,
  });
  // Normalization supplies monitor defaults, but must not rewrite unrelated
  // review/authorization settings (including forward-compatible policy fields).
  const storedPolicy = { ...(issue.executionPolicy ?? {}) };
  if (policy?.monitor) storedPolicy.monitor = policy.monitor;
  else delete storedPolicy.monitor;
  return { ...transition.patch, executionPolicy: Object.keys(storedPolicy).length ? storedPolicy : null } as Partial<typeof issues.$inferInsert>;
}

/** A saved result can settle into this schedule even if its limits elapsed
 * during workspace recovery. The scheduler owns applying those limits next. */
export function scheduledIssueMonitorWait(
  issue: typeof issues.$inferSelect,
  agentId: string,
): string | null {
  if (issue.assigneeAgentId !== agentId || issue.assigneeUserId ||
      !["in_progress", "in_review"].includes(issue.status) || !issue.monitorNextCheckAt) return null;
  const monitor = normalizeStoredIssueExecutionPolicy(issue.executionPolicy)?.monitor;
  if (!monitor || monitor.serviceName === PROVIDER_QUOTA_MONITOR_SERVICE_NAME ||
      Date.parse(monitor.nextCheckAt) !== issue.monitorNextCheckAt.getTime()) return null;
  return issue.monitorNextCheckAt.toISOString();
}

/** New provider results still need an unexpired, unexhausted monitor. */
export function eligibleIssueMonitorWait(
  issue: typeof issues.$inferSelect,
  agentId: string,
  now = new Date(),
): string | null {
  const nextCheckAt = scheduledIssueMonitorWait(issue, agentId);
  if (!nextCheckAt) return null;
  const monitor = normalizeStoredIssueExecutionPolicy(issue.executionPolicy)!.monitor!;
  if ((monitor.timeoutAt && Date.parse(monitor.timeoutAt) <= now.getTime()) ||
      (monitor.maxAttempts != null && issue.monitorAttemptCount >= monitor.maxAttempts)) return null;
  return nextCheckAt;
}
