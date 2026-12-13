import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { issues } from "@paperclipai/db";
import { resolveBaseMode } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { activeTaskModeRegistry, taskModeDefinition } from "./registry.js";

/**
 * Named hook points a plugin task mode may fill (ADR 0018). Each upstream
 * caller asks the mode first and falls back to the mode's base when the hook
 * is unfilled, so a mode without hooks behaves exactly as its base mode, and
 * a task whose plugin is gone behaves as its base mode too.
 */
export interface TaskModeHooks {
  /**
   * Directive of the task markdown for a run of the task. Replaces the base
   * mode's directive; return null to keep it.
   */
  promptSection?(task: TaskModeTask): string[] | null;
  /**
   * Run liveness: whether a run of the task that produced no concrete action
   * is still fine because it is planning (as a Plan-mode run is).
   */
  runLiveness?(task: TaskModeTask): { planExempt?: boolean } | null;
  /**
   * Plan review: whether a settled run's plan document goes through the core
   * plan card, as in Plan mode. A Grilling task ends with a validated plan.
   */
  planReview?(task: TaskModeTask): boolean;
  /** End of run: called once a run of the task has settled. Errors are logged, never raised. */
  runEnd?(run: TaskModeRunEnd): void | Promise<void>;
  /**
   * Child assignment, filled on the parent's mode: the agent a sub-task created
   * without assignee gets. Return undefined to leave the choice to the core.
   */
  childAssignee?(child: TaskModeChild): { assigneeAgentId: string | null } | undefined;
  /**
   * Run settings of the mode (ADR 0031): the model, effort and provider a task
   * created in, or switched to, the mode gets, unless it already has run
   * settings. Return null to leave the model to the agent and task routing.
   */
  runSettings?(task: TaskModeRunSettingsTask): TaskModeRunSettings | null | undefined;
}

export interface TaskModeRunSettingsTask {
  companyId: string;
  workMode: string;
}

export interface TaskModeRunSettings {
  model: string;
  effort?: string | null;
  provider?: string | null;
}

export interface TaskModeChild {
  companyId: string;
  workMode: string;
  parent: { id: string; workMode: string; assigneeAgentId: string | null };
}

export interface TaskModeTask {
  id?: string | null;
  identifier?: string | null;
  title?: string | null;
  workMode: string;
}

export interface TaskModeRunEnd {
  companyId: string;
  issueId: string;
  runId: string;
  agentId: string;
  workMode: string;
  status: "succeeded" | "failed" | "timed_out" | "cancelled";
}

function hooksOf(workMode: string | null | undefined): TaskModeHooks | null {
  return taskModeDefinition(workMode)?.hooks ?? null;
}

/** Task markdown directive of a plugin mode; null keeps the base mode's directive. */
export function taskModePromptSection(task: { workMode?: string | null } & Omit<TaskModeTask, "workMode">): string[] | null {
  const hook = hooksOf(task.workMode)?.promptSection;
  if (!hook || !task.workMode) return null;
  try {
    const section = hook({ ...task, workMode: task.workMode });
    return section && section.length > 0 ? section : null;
  } catch (error) {
    logger.warn({ workMode: task.workMode, error }, "Task mode prompt section failed; the base mode's directive is used");
    return null;
  }
}

/** Liveness planning exemption: the base mode's, unless the mode's hook decides. */
export function taskModePlanExempt(workMode: string | null | undefined): boolean {
  const base = resolveBaseMode(workMode) === "planning";
  const hook = hooksOf(workMode)?.runLiveness;
  if (!hook || !workMode) return base;
  try {
    return hook({ workMode })?.planExempt ?? base;
  } catch {
    return base;
  }
}

/** Whether a run's plan goes through the core plan card: Plan mode, or a mode whose hook asks for it. */
export function taskModeReviewsPlan(workMode: string | null | undefined, task: Omit<TaskModeTask, "workMode"> = {}): boolean {
  if (resolveBaseMode(workMode) === "planning") return true;
  const hook = hooksOf(workMode)?.planReview;
  if (!hook || !workMode) return false;
  try {
    return hook({ ...task, workMode }) === true;
  } catch {
    return false;
  }
}

function anyRunEndHook(): boolean {
  const registry = activeTaskModeRegistry();
  return Boolean(registry?.hasHook("runEnd"));
}

/**
 * Hook point of run settlement: hands a settled run to its task's mode.
 * Reads the task only while some registered mode fills `runEnd`.
 */
export async function notifyTaskModeRunEnd(
  db: Db,
  run: { companyId: string; runId: string; agentId: string; issueId: string | null; status: string },
): Promise<void> {
  if (!run.issueId || !anyRunEndHook()) return;
  if (!["succeeded", "failed", "timed_out", "cancelled"].includes(run.status)) return;
  try {
    const [issue] = await db.select({ workMode: issues.workMode }).from(issues)
      .where(and(eq(issues.id, run.issueId), eq(issues.companyId, run.companyId))).limit(1);
    const hook = hooksOf(issue?.workMode)?.runEnd;
    if (!issue || !hook) return;
    const { companyId, runId, agentId, issueId } = run;
    await hook({ companyId, runId, agentId, issueId, workMode: issue.workMode, status: run.status as TaskModeRunEnd["status"] });
  } catch (error) {
    logger.warn({ runId: run.runId, issueId: run.issueId, error }, "Task mode run-end hook failed");
  }
}

/**
 * Hook point of task creation: a sub-task created without assignee takes the
 * agent its parent's mode chooses. Reads the parent only while some mode fills
 * `childAssignee`. Returns the agent, or undefined to keep the input.
 */
export async function taskModeChildAssignee(
  db: Db,
  companyId: string,
  input: { parentId?: string | null; workMode?: string | null; assigneeAgentId?: string | null; assigneeUserId?: string | null },
): Promise<string | null | undefined> {
  if (!input.parentId || input.assigneeAgentId || input.assigneeUserId) return undefined;
  if (!activeTaskModeRegistry()?.hasHook("childAssignee")) return undefined;
  const [parent] = await db.select({ id: issues.id, workMode: issues.workMode, assigneeAgentId: issues.assigneeAgentId })
    .from(issues).where(and(eq(issues.id, input.parentId), eq(issues.companyId, companyId))).limit(1);
  const hook = hooksOf(parent?.workMode)?.childAssignee;
  if (!parent || !hook) return undefined;
  try {
    return hook({ companyId, workMode: input.workMode ?? "standard", parent })?.assigneeAgentId;
  } catch (error) {
    logger.warn({ parentId: parent.id, error }, "Task mode child assignment failed; the sub-task keeps its input");
    return undefined;
  }
}
