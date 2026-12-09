import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { projectFutureMilestones } from "@paperclipai/db";
import type {
  CreateProjectFutureMilestoneInput,
  ReorderProjectFutureMilestonesInput,
  UpdateProjectFutureMilestoneInput,
} from "@paperclipai/shared";
import type { ProjectFutureMilestone } from "@paperclipai/shared";
import { badRequest, notFound } from "../errors.js";

export function projectFutureMilestoneService(db: Db) {
  return {
    list: async (companyId: string, projectId: string): Promise<ProjectFutureMilestone[]> => {
      return db
        .select()
        .from(projectFutureMilestones)
        .where(
          and(
            eq(projectFutureMilestones.companyId, companyId),
            eq(projectFutureMilestones.projectId, projectId),
          ),
        )
        .orderBy(asc(projectFutureMilestones.position), asc(projectFutureMilestones.createdAt));
    },

    create: async (
      companyId: string,
      projectId: string,
      input: CreateProjectFutureMilestoneInput,
    ): Promise<ProjectFutureMilestone> => {
      return db.transaction(async (tx) => {
        const [{ nextPosition }] = await tx
          .select({ nextPosition: sql<number>`coalesce(max(${projectFutureMilestones.position}), -1) + 1` })
          .from(projectFutureMilestones)
          .where(eq(projectFutureMilestones.projectId, projectId));
        const [row] = await tx
          .insert(projectFutureMilestones)
          .values({
            companyId,
            projectId,
            label: input.label,
            dueApprox: input.dueApprox ?? null,
            position: nextPosition,
          })
          .returning();
        return row!;
      });
    },

    update: async (
      companyId: string,
      projectId: string,
      id: string,
      input: UpdateProjectFutureMilestoneInput,
    ): Promise<ProjectFutureMilestone | null> => {
      const patch: Partial<typeof projectFutureMilestones.$inferInsert> = { updatedAt: new Date() };
      if (input.label !== undefined) patch.label = input.label;
      if (input.dueApprox !== undefined) patch.dueApprox = input.dueApprox;
      const [row] = await db
        .update(projectFutureMilestones)
        .set(patch)
        .where(
          and(
            eq(projectFutureMilestones.id, id),
            eq(projectFutureMilestones.companyId, companyId),
            eq(projectFutureMilestones.projectId, projectId),
          ),
        )
        .returning();
      return row ?? null;
    },

    remove: async (companyId: string, projectId: string, id: string): Promise<ProjectFutureMilestone | null> => {
      const [row] = await db
        .delete(projectFutureMilestones)
        .where(
          and(
            eq(projectFutureMilestones.id, id),
            eq(projectFutureMilestones.companyId, companyId),
            eq(projectFutureMilestones.projectId, projectId),
          ),
        )
        .returning();
      return row ?? null;
    },

    reorder: async (
      companyId: string,
      projectId: string,
      input: ReorderProjectFutureMilestonesInput,
    ): Promise<ProjectFutureMilestone[]> => {
      return db.transaction(async (tx) => {
        const existing = await tx
          .select({ id: projectFutureMilestones.id })
          .from(projectFutureMilestones)
          .where(
            and(
              eq(projectFutureMilestones.companyId, companyId),
              eq(projectFutureMilestones.projectId, projectId),
            ),
          );
        const existingIds = new Set(existing.map((row) => row.id));
        const requestedIds = new Set(input.orderedIds);
        if (existingIds.size !== requestedIds.size || [...existingIds].some((id) => !requestedIds.has(id))) {
          throw badRequest("orderedIds must list exactly the project's future milestones");
        }
        for (const [index, id] of input.orderedIds.entries()) {
          await tx
            .update(projectFutureMilestones)
            .set({ position: index, updatedAt: new Date() })
            .where(
              and(
                eq(projectFutureMilestones.id, id),
                eq(projectFutureMilestones.companyId, companyId),
                eq(projectFutureMilestones.projectId, projectId),
              ),
            );
        }
        return tx
          .select()
          .from(projectFutureMilestones)
          .where(
            and(
              eq(projectFutureMilestones.companyId, companyId),
              eq(projectFutureMilestones.projectId, projectId),
            ),
          )
          .orderBy(asc(projectFutureMilestones.position));
      });
    },

    getOwned: async (companyId: string, projectId: string, id: string): Promise<ProjectFutureMilestone | null> => {
      const [row] = await db
        .select()
        .from(projectFutureMilestones)
        .where(
          and(
            eq(projectFutureMilestones.id, id),
            eq(projectFutureMilestones.companyId, companyId),
            eq(projectFutureMilestones.projectId, projectId),
          ),
        )
        .limit(1);
      return row ?? null;
    },
  };
}

export function requireProjectFutureMilestone(row: ProjectFutureMilestone | null): ProjectFutureMilestone {
  if (!row) throw notFound("Project future milestone not found");
  return row;
}
