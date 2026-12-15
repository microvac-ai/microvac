import { z } from "zod";

export const publicationTypeSchema = z.string().trim().min(1).max(80);
export const publicationContentSchema = z.record(z.string(), z.unknown());
export const publicationValidationPhaseSchema = z.string().trim().min(1).max(80);

export const createPublicationSchema = z
  .object({
    type: publicationTypeSchema,
    content: publicationContentSchema.optional(),
  })
  .strict();

export const bulkCreatePublicationsSchema = z
  .object({
    items: z.array(createPublicationSchema).min(1).max(100),
  })
  .strict();

export const expectedVersionSchema = z.number().int().min(1);

export const approvePublicationPhaseSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    phase: publicationValidationPhaseSchema,
  })
  .strict();

export const requestPublicationReworkSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    affectedPhases: z.array(publicationValidationPhaseSchema).min(1).max(20),
  })
  .strict();

export const bulkPublicationDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    id: z.string().guid(),
    expectedVersion: expectedVersionSchema,
    decision: z.literal("approve"),
    phase: publicationValidationPhaseSchema,
  }).strict(),
  z.object({
    id: z.string().guid(),
    expectedVersion: expectedVersionSchema,
    decision: z.literal("rework"),
    affectedPhases: z.array(publicationValidationPhaseSchema).min(1).max(20),
  }).strict(),
]);

export const bulkDecidePublicationsSchema = z
  .object({
    decisions: z.array(bulkPublicationDecisionSchema).min(1).max(100),
  })
  .strict();

export const expectedVersionBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
  })
  .strict();

export const recordPublicationOutcomeSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    outcome: z.enum(["published", "to_verify", "failed"]),
    link: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();

export const setScheduledDateSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    scheduledAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const updatePublicationContentSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    content: publicationContentSchema,
  })
  .strict();
