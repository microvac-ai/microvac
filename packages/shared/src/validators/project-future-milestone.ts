import { z } from "zod";

export const createProjectFutureMilestoneSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    dueApprox: z.string().trim().min(1).max(50).optional().nullable(),
  })
  .strict();

export const updateProjectFutureMilestoneSchema = z
  .object({
    label: z.string().trim().min(1).max(200).optional(),
    dueApprox: z.string().trim().min(1).max(50).optional().nullable(),
  })
  .strict()
  .refine((value) => value.label !== undefined || value.dueApprox !== undefined, {
    message: "At least one field must be provided",
  });

export const reorderProjectFutureMilestonesSchema = z
  .object({
    orderedIds: z.array(z.string().guid()).min(1).max(500),
  })
  .strict();

export type CreateProjectFutureMilestoneInput = z.infer<typeof createProjectFutureMilestoneSchema>;
export type UpdateProjectFutureMilestoneInput = z.infer<typeof updateProjectFutureMilestoneSchema>;
export type ReorderProjectFutureMilestonesInput = z.infer<typeof reorderProjectFutureMilestonesSchema>;
