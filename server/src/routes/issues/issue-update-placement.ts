import { issues as issueRows } from "@paperclipai/db";
import type { IssueParentAdjustment } from "@paperclipai/shared";
import { and, eq } from "drizzle-orm";
import { projectPauseService } from "../../microvac/project-pause/service.js";
import { planParentChange, type IssueParentDepthPolicy } from "../../services/issue-hierarchy.js";
import { ensurePersonalPrivateProject } from "../../services/projects.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";

export type ParentPlacement = {
  depthPolicy: IssueParentDepthPolicy;
  adjusted: IssueParentAdjustment | null;
  /** The parent that the service must find again when it saves. `undefined` when there is nothing to compare. */
  expectedParentId: string | null | undefined;
  /** The parent this update will actually write, for checks that depend on it. */
  plannedParentId: string | null | undefined;
  /** Activity records the parent actually written and why it differs from the request. */
  activityDetails: Record<string, unknown>;
};

/**
 * Board users move tasks to any depth. An agent move into a child is
 * placed beside it, and an agent move of a task with children is skipped,
 * both with a notice instead of an error.
 * The service places the move again and rejects it if the tree changed
 * after this check (`expectedParentId`); it also keeps the requested
 * parent as the privacy source when the move is placed beside it.
 * Returns null when the request is answered.
 */
export async function placeIssueUpdate(
  deps: UpdateIssueRouteDeps,
  update: IssueUpdateRequest,
): Promise<ParentPlacement | null> {
  const { req, existing, fields } = update;
  const depthPolicy: IssueParentDepthPolicy = req.actor.type === "board" ? "allow_nested" : "flatten";
  const moves = typeof fields.parentId === "string" && fields.parentId !== existing.parentId;
  if (depthPolicy !== "flatten" || !moves) {
    return {
      depthPolicy,
      adjusted: null,
      expectedParentId: undefined,
      plannedParentId: fields.parentId,
      activityDetails: {},
    };
  }
  const plan = await planFlatMove(deps, update, fields.parentId, depthPolicy);
  if (!(await assertPlacedParentWritable(deps, update, plan.parentId))) return null;
  // `undefined` means the move is skipped; `null` is a valid top-level placement.
  const parentId = plan.parentId === undefined ? existing.parentId : plan.parentId;
  const { adjustment } = plan;
  return {
    depthPolicy,
    adjusted: adjustment,
    expectedParentId: parentId,
    plannedParentId: parentId,
    activityDetails: adjustment
      ? { parentId, requestedParentId: adjustment.requestedParent?.id ?? null, parentAdjusted: adjustment }
      : {},
  };
}

async function planFlatMove(
  { db, svc, loadRouteParentChain }: UpdateIssueRouteDeps,
  { existing }: IssueUpdateRequest,
  requestedParentId: string,
  depthPolicy: IssueParentDepthPolicy,
) {
  const [child] = await db
    .select({ id: issueRows.id })
    .from(issueRows)
    .where(and(eq(issueRows.companyId, existing.companyId), eq(issueRows.parentId, existing.id)))
    .limit(1);
  const currentParent = child && existing.parentId ? await svc.getById(existing.parentId) : null;
  return planParentChange(
    existing,
    await loadRouteParentChain(existing.companyId, requestedParentId),
    requestedParentId,
    Boolean(child),
    currentParent ? { id: currentParent.id, identifier: currentParent.identifier ?? null } : null,
    depthPolicy,
  );
}

/** An agent must also have access to the parent that replaces the one it asked for. */
async function assertPlacedParentWritable(
  { svc, assertIssueWriteInfluenceAllowed }: UpdateIssueRouteDeps,
  { req, res, fields }: IssueUpdateRequest,
  parentId: string | null | undefined,
) {
  if (req.actor.type !== "agent" || !parentId || parentId === fields.parentId) return true;
  const parent = await svc.getById(parentId);
  if (parent && (await assertIssueWriteInfluenceAllowed(req, res, parent))) return true;
  if (!res.headersSent) res.status(404).json({ error: "Parent issue not found" });
  return false;
}

/** Chooses and checks the project of the task. Returns false when the request is answered. */
export async function selectUpdateProject(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest): Promise<boolean> {
  const { req, body, existing, fields, actor } = update;
  if (!(await usePersonalProjectForPrivateTask(deps, update))) return false;
  if (fields.projectId && !(await assertProjectReadable(deps, update, fields.projectId))) return false;
  // Microvac ADR 0030: « Reactivate the project » on a person's update
  // (typically an assignment) resumes a manually paused project first.
  const projectId = fields.projectId ?? existing.projectId;
  if (body.reactivateProject === true && req.actor.type === "board" && projectId) {
    await projectPauseService(deps.db).reactivateForTask(projectId, actor.actorId);
  }
  return true;
}

async function usePersonalProjectForPrivateTask({ db }: UpdateIssueRouteDeps, update: IssueUpdateRequest) {
  const { req, res, body, existing, fields } = update;
  if (body.visibility !== "private" || existing.projectId || fields.projectId !== undefined) return true;
  const actorUserId = req.actor.type === "board" ? req.actor.userId : req.actor.onBehalfOfUserId;
  const responsibleUserId = existing.responsibleUserId ?? actorUserId;
  if (!responsibleUserId) {
    res.status(422).json({ error: "Private tasks require a responsible user" });
    return false;
  }
  const project = await db.transaction((tx) => ensurePersonalPrivateProject(tx, existing.companyId, responsibleUserId));
  fields.projectId = project.id;
  return true;
}

async function assertProjectReadable(
  { access, projectsSvc }: UpdateIssueRouteDeps,
  { req, res, existing }: IssueUpdateRequest,
  projectId: string,
) {
  const project = await projectsSvc.getById(projectId);
  if (project && project.companyId === existing.companyId) {
    const decision = await access.decide({
      actor: req.actor,
      action: "project:read",
      resource: { type: "project", companyId: existing.companyId, projectId: project.id },
    });
    if (decision.allowed) return true;
  }
  res.status(404).json({ error: "Project not found" });
  return false;
}
