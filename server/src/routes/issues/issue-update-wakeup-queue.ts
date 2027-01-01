import { logger } from "../../middleware/logger.js";
import { logActivity } from "../../services/index.js";
import { ISSUE_BLOCKERS_RESOLVED_WAKE_REASON } from "../../services/issue-dependency-wakeups.js";
import type { CommentIssue } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";

export type IssueUpdateWakeupDeps = Pick<
  UpdateIssueRouteDeps,
  "db" | "svc" | "heartbeat" | "logExpiredRequestConfirmations" | "destroyReusableSandboxLeasesForTerminalIssue"
>;
type IssueService = UpdateIssueRouteDeps["svc"];
export type UpdatedIssue = NonNullable<Awaited<ReturnType<IssueService["update"]>>>;
export type SavedComment = Awaited<ReturnType<IssueService["addComment"]>>;
export type WakeupRequest = NonNullable<Parameters<UpdateIssueRouteDeps["heartbeat"]["wakeup"]>[1]>;

/** What a committed task update tells the wakeup step. */
export type IssueUpdateWakeupInput = {
  /** The id from the request path. */
  id: string;
  existing: CommentIssue;
  issue: UpdatedIssue;
  actor: RouteActor;
  comment: SavedComment | null;
  commentIsFromAssigneeRun: boolean;
  goalCommentSteered: boolean;
  executionStageWakeup: { agentId: string; wakeup: WakeupRequest } | null;
  assigneeChanged: boolean;
  statusRestartsWork: boolean;
  blockerSetEdited: boolean;
  deferWakeForGoal: boolean;
  resumeRequested: boolean;
  reopened: boolean;
  reopenFromStatus: string | null;
  interruptedRunId: string | null;
  lostReviewPathRef: string | null;
  stopRelay: Awaited<ReturnType<IssueService["addStopRelayCommentIfNeeded"]>>;
};

/** Merges all wakeups of one update, so each agent gets one run per task. */
export class IssueUpdateWakeupQueue {
  private readonly wakeups = new Map<string, { agentId: string; wakeup: WakeupRequest }>();

  constructor(private readonly issue: UpdatedIssue) {}

  add(agentId: string, wakeup: WakeupRequest) {
    const { issue } = this;
    const wakeIssueId =
      wakeup.payload && typeof wakeup.payload === "object" && typeof wakeup.payload.issueId === "string"
        ? wakeup.payload.issueId
        : issue.id;
    // Provider turns use the task identifier as their session key. Board
    // messages must resume that same session instead of creating a UUID-keyed fork.
    if (wakeIssueId === issue.id && issue.externalConversationState && issue.identifier) {
      wakeup.contextSnapshot = { ...wakeup.contextSnapshot, taskKey: issue.identifier };
    }
    this.wakeups.set(`${agentId}:${wakeIssueId}`, { agentId, wakeup });
  }

  send(deps: IssueUpdateWakeupDeps, actor: RouteActor) {
    const { issue } = this;
    for (const { agentId, wakeup } of this.wakeups.values()) {
      deps.heartbeat
        .wakeup(agentId, wakeup)
        .then((wakeRun) => {
          if (wakeup.reason !== ISSUE_BLOCKERS_RESOLVED_WAKE_REASON) return;
          return logBlockersResolvedWake(deps, { issue, actor, agentId, wakeup, wakeupRunId: wakeRun?.id ?? null });
        })
        .catch((err) => logger.warn({ err, issueId: issue.id, agentId }, "failed to wake agent on issue update"));
    }
  }
}

function logBlockersResolvedWake(
  { db }: IssueUpdateWakeupDeps,
  input: { issue: UpdatedIssue; actor: RouteActor; agentId: string; wakeup: WakeupRequest; wakeupRunId: string | null },
) {
  const { issue, actor, agentId, wakeup, wakeupRunId } = input;
  const payload = wakeup.payload && typeof wakeup.payload === "object" ? wakeup.payload : {};
  return logActivity(db, {
    companyId: issue.companyId,
    actorType: "system",
    actorId: "issue_update",
    agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action: "issue.blockers_resolved_wake_emitted",
    entityType: "issue",
    entityId: typeof payload.issueId === "string" ? payload.issueId : issue.id,
    details: {
      source: wakeup.contextSnapshot?.source ?? "issue.update",
      wakeupRunId,
      idempotencyKey: wakeup.idempotencyKey ?? null,
      resolvedBlockerIssueId:
        typeof payload.resolvedBlockerIssueId === "string" ? payload.resolvedBlockerIssueId : null,
      blockerIssueIds: Array.isArray(payload.blockerIssueIds) ? payload.blockerIssueIds : [],
    },
  });
}
