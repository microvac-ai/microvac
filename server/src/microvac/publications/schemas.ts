import { z } from "zod";

export const publicationTypeSchema = z.string().trim().min(1).max(80);
export const publicationContentSchema = z.record(z.string(), z.unknown());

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

export const expectedVersionBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
  })
  .strict();

/** A comment on a verdict (ADR 0042 "Verdicts"): required for rework/reject, optional for approve/reopen — enforced in the service (port.ts), not here, since the rule depends on which decision this body belongs to. */
export const publicationVerdictCommentSchema = z.string().trim().min(1).max(5000);

export const recordPublicationVerdictSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    comment: publicationVerdictCommentSchema.optional(),
  })
  .strict();

export const bulkPublicationDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    id: z.string().guid(),
    expectedVersion: expectedVersionSchema,
    decision: z.literal("approve"),
    comment: publicationVerdictCommentSchema.optional(),
  }).strict(),
  z.object({
    id: z.string().guid(),
    expectedVersion: expectedVersionSchema,
    decision: z.literal("rework"),
    comment: publicationVerdictCommentSchema.optional(),
  }).strict(),
  z.object({
    id: z.string().guid(),
    expectedVersion: expectedVersionSchema,
    decision: z.literal("reject"),
    comment: publicationVerdictCommentSchema.optional(),
  }).strict(),
  z.object({
    id: z.string().guid(),
    expectedVersion: expectedVersionSchema,
    decision: z.literal("reopen"),
    comment: publicationVerdictCommentSchema.optional(),
  }).strict(),
]);

export const bulkDecidePublicationsSchema = z
  .object({
    decisions: z.array(bulkPublicationDecisionSchema).min(1).max(100),
  })
  .strict();

export const recordPublicationOutcomeSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    outcome: z.enum(["published", "to_verify", "failed"]),
    link: z.string().trim().min(1).max(2000).url("Publication link must be a valid URL").optional(),
  })
  .strict();

/** Body of the human-reserved `/plan` route (ADR 0042: authorizes the send and stores its date, atomically). */
export const planPublicationSendSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    scheduledAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const proposePublicationDateSchema = z.object({
  expectedVersion: expectedVersionSchema,
  proposedAt: z.string().datetime({ offset: true }),
}).strict();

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
