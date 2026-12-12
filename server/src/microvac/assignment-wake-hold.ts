import { logger } from "../middleware/logger.js";
import { queueIssueAssignmentWakeup } from "../services/issue-assignment-wakeup.js";
import { applyHook, hasHook } from "./kernel/hooks.js";

/**
 * Hook point a plugin uses to finish its work on a task created already
 * assigned before the assignee wakes (MON-1664: the `task-routing` plugin
 * chooses the run settings first, so the first run uses them). The wake
 * waits for the handlers, at most `ASSIGNMENT_WAKE_HOLD_MS`; a handler that
 * fails or runs late never cancels it. Without a handler the wake is queued
 * at once, as before.
 */
declare module "./kernel/hooks.js" {
  interface HookPoints {
    "issue.assignmentWake.before": {
      value: null;
      context: AssignmentWakeHoldContext;
    };
  }
}

export interface AssignmentWakeHoldContext {
  companyId: string;
  issueId: string;
  /** The agent about to be woken. */
  assigneeAgentId: string;
  /** How the task came to be: `create`, `child_create`… */
  mutation: string;
}

/** Longest a created task's wake waits for the plugins (the decision model times out at 30 s). */
export const ASSIGNMENT_WAKE_HOLD_MS = 40_000;

const HOOK = "issue.assignmentWake.before";

type WakeInput = Parameters<typeof queueIssueAssignmentWakeup>[0];

function withTimeout(work: Promise<unknown>, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
    timer.unref?.();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * `queueIssueAssignmentWakeup` for a task just created: lets the plugins
 * act on it first (`issue.assignmentWake.before`), then queues the wake.
 */
export function queueCreatedIssueWakeup(
  input: WakeInput & { issue: WakeInput["issue"] & { companyId: string } },
  options: { holdMs?: number } = {},
) {
  const { issue } = input;
  if (!issue.assigneeAgentId || issue.status === "backlog" || !hasHook(HOOK)) {
    return queueIssueAssignmentWakeup(input);
  }
  const context: AssignmentWakeHoldContext = {
    companyId: issue.companyId,
    issueId: issue.id,
    assigneeAgentId: issue.assigneeAgentId,
    mutation: input.mutation,
  };
  return (async () => {
    try {
      const outcome = await withTimeout(applyHook(HOOK, null, context), options.holdMs ?? ASSIGNMENT_WAKE_HOLD_MS);
      if (outcome === "timeout") logger.warn({ issueId: issue.id }, "assignment wake hold timed out; waking the assignee");
    } catch (err) {
      logger.warn({ err, issueId: issue.id }, "assignment wake hold failed; waking the assignee");
    }
    return queueIssueAssignmentWakeup(input);
  })();
}
