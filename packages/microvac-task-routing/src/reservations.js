// @ts-check
/**
 * Reserved projects (ADR 0021) outside the routing loop: the 422 check behind
 * the `issue.assignment.check` hook point, and the routing refusal
 * instruction behind `issue.wakePrompt.sections`.
 */
import { isReservedElsewhere, normalizeSettings } from "./routing.js";

/**
 * @typedef {{ status: "allowed" } | { status: "rejected", message: string, reservedProjects: { id: string, name: string }[] }} AssignmentVerdict
 * @typedef {{ companyId: string, actorAgentId: string | null, assigneeAgentId: string, projectId: string | null }} AssignmentContext
 * @typedef {{
 *   settings(companyId: string): Promise<unknown>,
 *   agents(companyId: string): Promise<import("./routing.js").Agent[]>,
 *   projects(companyId: string): Promise<import("./routing.js").Project[]>,
 *   routedAwaitingAnswer(companyId: string, issueId: string, agentId: string): Promise<boolean>,
 * }} ReservationPort
 */

/** The wake prompt section that lets a routed agent refuse the task. */
export const REFUSAL_SECTION = [
  "## Task routing: refuse if this task is not yours",
  "",
  "Task routing assigned this task to you; nobody chose you by hand. First decide whether it is yours, from your role and the task's project.",
  "If it is not: unassign yourself (`PATCH /api/issues/{issueId}` with `assigneeAgentId: null`, `status: \"todo\"` and a one-line `comment` saying why), then stop.",
  "Do not start anything before or after refusing: no worktree, no checkout, no card, no question, no new task. Task routing then routes it to someone else.",
  "If it is yours, carry on normally.",
].join("\n");

/**
 * The hook handler: an agent may not put an agent on a task outside the
 * projects that agent is reserved to. Tasks without project always pass.
 * @param {AssignmentVerdict} value
 * @param {AssignmentContext} context
 * @param {ReservationPort} port
 * @returns {Promise<AssignmentVerdict>}
 */
export async function checkAssignment(value, context, port) {
  if (value.status === "rejected") return value;
  const settings = normalizeSettings(await port.settings(context.companyId));
  if (!isReservedElsewhere(context.assigneeAgentId, context.projectId, settings)) return value;
  const reservedIds = settings.reservations[context.assigneeAgentId] ?? [];
  /** @type {import("./routing.js").Project[]} */
  let projects = [];
  /** @type {import("./routing.js").Agent[]} */
  let agents = [];
  try {
    [projects, agents] = await Promise.all([port.projects(context.companyId), port.agents(context.companyId)]);
  } catch {
    // No database attached yet: answer with ids.
  }
  const nameOf = (/** @type {string} */ id) => projects.find((project) => project.id === id)?.name ?? id;
  const reservedProjects = reservedIds.map((id) => ({ id, name: nameOf(id) }));
  const agentName = agents.find((agent) => agent.id === context.assigneeAgentId)?.name ?? "This agent";
  return {
    status: "rejected",
    message: `${agentName} is reserved to ${reservedProjects.length > 1 ? "projects" : "project"} ${reservedProjects
      .map((project) => project.name)
      .join(", ")}; this task is in project ${nameOf(/** @type {string} */ (context.projectId))}. Assign someone else, or move the task to one of these projects.`,
    reservedProjects,
  };
}

/**
 * The hook handler: the routed agent's wake carries the refusal instruction
 * while it has not answered the routing.
 * @param {string[]} value
 * @param {{ companyId: string, issueId: string, agentId: string }} context
 * @param {ReservationPort} port
 * @returns {Promise<string[]>}
 */
export async function refusalSections(value, context, port) {
  const settings = normalizeSettings(await port.settings(context.companyId));
  if (!settings.enabled || !settings.reservedProjects) return value;
  try {
    if (!(await port.routedAwaitingAnswer(context.companyId, context.issueId, context.agentId))) return value;
  } catch {
    // No database attached yet: no instruction rather than a failed wake.
    return value;
  }
  return [...value, REFUSAL_SECTION.replace("{issueId}", context.issueId)];
}
