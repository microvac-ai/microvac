import { z } from "zod";

export const writeProjectHermesSummarySchema = z
  .object({
    content: z.string().trim().min(1).max(20_000),
    generatingIssueId: z.string().guid().optional().nullable(),
  })
  .strict();

export type WriteProjectHermesSummaryInput = z.infer<typeof writeProjectHermesSummarySchema>;
