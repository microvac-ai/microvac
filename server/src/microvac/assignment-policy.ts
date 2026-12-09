import { unprocessable } from "../errors.js";
import { applyHook } from "./kernel/hooks.js";

/**
 * Hook point through which a plugin limits the agents another agent may put
 * on a task (ADR 0021: the `task-routing` plugin's reserved projects). It
 * sits next to the model allowlist (`issue.runSettings.check`) but runs once
 * the assignee and the task's project are resolved. Only agents are checked;
 * board users are never limited. Without a handler every assignment passes.
 */
declare module "./kernel/hooks.js" {
  interface HookPoints {
    "issue.assignment.check": {
      value: AssignmentVerdict;
      context: AssignmentCheckContext;
    };
  }
}

export interface ReservedProject {
  id: string;
  name: string;
}

export type AssignmentVerdict =
  | { status: "allowed" }
  | { status: "rejected"; message: string; reservedProjects: ReservedProject[] };

export interface AssignmentCheckContext {
  companyId: string;
  /** The agent making the change. */
  actorAgentId: string | null;
  assigneeAgentId: string;
  /** The task's project once the change applies (inherited or chosen). */
  projectId: string | null;
}

interface AssignmentActor {
  actor: { type: string; agentId?: string | null };
}

/**
 * Refuses with 422, naming the reserved projects, an agent putting another
 * agent (or itself) on a task outside the projects that agent is reserved to.
 */
export async function assertAgentAssignmentAllowed(
  req: AssignmentActor,
  companyId: string,
  scope: { assigneeAgentId?: string | null; projectId?: string | null } | undefined,
): Promise<void> {
  if (req.actor.type !== "agent") return;
  const assigneeAgentId = scope?.assigneeAgentId ?? null;
  if (!assigneeAgentId) return;
  const verdict = await applyHook(
    "issue.assignment.check",
    { status: "allowed" },
    { companyId, actorAgentId: req.actor.agentId ?? null, assigneeAgentId, projectId: scope?.projectId ?? null },
  );
  if (verdict.status === "rejected") {
    throw unprocessable(verdict.message, { code: "agent_reserved_to_projects", reservedProjects: verdict.reservedProjects });
  }
}
