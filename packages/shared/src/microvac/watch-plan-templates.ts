/**
 * Watch plan templates (ADR 0037 "Templates", MON-1769): a named, reusable
 * ordered check list an agent arms with just the PR URL (`microvac issue
 * monitor-plan <issueId> --template <name> --pr <url>`), plus a per-project
 * default template that the server arms instead of the plain `monitor-pr`
 * single-stage monitor. Only the board edits a template directly; an agent
 * may only read templates and propose a change through a decision card
 * (`docs/microvac/watch-plan.md`).
 */
import { z } from "zod";
import { watchPlanCheckSpecSchema, type WatchPlanCheckSpecInput, type WatchPlanCheckType } from "./watch-plan.js";

/**
 * Check types whose `params.prUrl` a template omits: the PR URL is the one
 * parameter supplied when the template is armed (ADR 0037), not stored on
 * the template itself.
 */
export const WATCH_PLAN_TEMPLATE_PR_URL_CHECK_TYPES: readonly WatchPlanCheckType[] = [
  "pr_ci",
  "pr_merge",
  "workflow_on_sha",
  "npm_version",
];

const templatePrCiCheckSchema = z.object({
  type: z.literal("pr_ci"),
  params: z.object({
    maxAttempts: z.number().int().positive().max(100).optional(),
    timeoutAt: z.string().datetime().optional(),
  }).strict(),
}).strict();

const templatePrMergeCheckSchema = z.object({
  type: z.literal("pr_merge"),
  params: z.object({}).strict(),
}).strict();

const templateWorkflowOnShaCheckSchema = z.object({
  type: z.literal("workflow_on_sha"),
  params: z.object({
    workflowName: z.string().trim().min(1).max(200),
    branch: z.string().trim().min(1).max(200),
    appearTimeoutMs: z.number().int().positive().optional(),
    completeTimeoutMs: z.number().int().positive().optional(),
    intervalMs: z.number().int().positive().optional(),
  }).strict(),
}).strict();

const templateNpmVersionCheckSchema = z.object({
  type: z.literal("npm_version"),
  params: z.object({
    package: z.string().trim().min(1).max(214),
    distTag: z.string().trim().min(1).max(100),
    tagPrefix: z.string().trim().min(1).max(50).optional(),
    versionTimeoutMs: z.number().int().positive().optional(),
    intervalMs: z.number().int().positive().optional(),
  }).strict(),
}).strict();

// `http_content_match` and `external_service` take no `prUrl`: a template
// reuses their ad-hoc check schema unchanged.
const templateHttpContentMatchCheckSchema = watchPlanCheckSpecSchema.options.find(
  (option) => option.shape.type.value === "http_content_match",
)!;
const templateExternalServiceCheckSchema = watchPlanCheckSpecSchema.options.find(
  (option) => option.shape.type.value === "external_service",
)!;

/** One check in a template's ordered list: same shape as an ad-hoc check, minus `prUrl`. */
export const watchPlanTemplateCheckSpecSchema = z.discriminatedUnion("type", [
  templatePrCiCheckSchema,
  templatePrMergeCheckSchema,
  templateWorkflowOnShaCheckSchema,
  templateNpmVersionCheckSchema,
  templateHttpContentMatchCheckSchema,
  templateExternalServiceCheckSchema,
]);

export type WatchPlanTemplateCheckSpec = z.infer<typeof watchPlanTemplateCheckSpecSchema>;

/** `POST /api/projects/:projectId/watch-plan-templates` (board only). */
export const createWatchPlanTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  checks: z.array(watchPlanTemplateCheckSpecSchema).min(1).max(20),
  isDefault: z.boolean().optional(),
}).strict();
export type CreateWatchPlanTemplateRequest = z.infer<typeof createWatchPlanTemplateRequestSchema>;

/** `PATCH /api/projects/:projectId/watch-plan-templates/:templateId` (board only). */
export const updateWatchPlanTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  checks: z.array(watchPlanTemplateCheckSpecSchema).min(1).max(20).optional(),
  isDefault: z.boolean().optional(),
}).strict().refine((body) => Object.keys(body).length > 0, { message: "At least one field is required" });
export type UpdateWatchPlanTemplateRequest = z.infer<typeof updateWatchPlanTemplateRequestSchema>;

export interface WatchPlanTemplate {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  checks: WatchPlanTemplateCheckSpec[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * `POST /api/issues/:id/watch-plan-template-proposals` (MON-1816, ADR 0037):
 * an agent proposes a new template or a change to one on its own task. The
 * server does not apply anything yet — it only files a `request_confirmation`
 * card; `watchPlanTemplateProposalPayloadSchema` below is that card's typed
 * `templateProposal` payload field, applied only once a board user accepts it
 * (`.../accept`), through the same `createWatchPlanTemplate` /
 * `updateWatchPlanTemplate` the board's own CRUD routes use.
 */
export const proposeWatchPlanTemplateRequestSchema = z.object({
  projectId: z.string().guid(),
  mode: z.enum(["create", "update"]),
  templateId: z.string().guid().optional(),
  name: z.string().trim().min(1).max(200),
  checks: z.array(watchPlanTemplateCheckSpecSchema).min(1).max(20),
  isDefault: z.boolean().optional(),
}).strict().refine(
  (body) => body.mode === "create" || !!body.templateId,
  { message: "templateId is required when mode is \"update\"", path: ["templateId"] },
);
export type ProposeWatchPlanTemplateRequest = z.infer<typeof proposeWatchPlanTemplateRequestSchema>;

/** The `templateProposal` field carried on the card's `request_confirmation` payload. */
export const watchPlanTemplateProposalPayloadSchema = z.object({
  version: z.literal(1),
  projectId: z.string().guid(),
  mode: z.enum(["create", "update"]),
  templateId: z.string().guid().optional(),
  name: z.string().trim().min(1).max(200),
  checks: z.array(watchPlanTemplateCheckSpecSchema).min(1).max(20),
  isDefault: z.boolean().optional(),
  proposedByAgentId: z.string().guid(),
}).strict();
export type WatchPlanTemplateProposalPayload = z.infer<typeof watchPlanTemplateProposalPayloadSchema>;

/** The `templateProposal` field carried on the card's `request_confirmation` result once resolved. */
export const watchPlanTemplateProposalResultSchema = z.object({
  version: z.literal(1),
  status: z.enum(["executed", "declined"]),
  templateId: z.string().guid().optional(),
  updatedAt: z.string().datetime({ offset: true }),
}).strict();
export type WatchPlanTemplateProposalResult = z.infer<typeof watchPlanTemplateProposalResultSchema>;

/**
 * Expands a template's checks into an ad-hoc arm-ready check list by
 * injecting `prUrl` into every check type that needs it. Pure, no I/O: used
 * both by `monitor-plan --template` and by the server's default-template
 * substitution of a plain `monitor-pr` arm.
 */
export function expandWatchPlanTemplateChecks(
  checks: WatchPlanTemplateCheckSpec[],
  prUrl: string,
): WatchPlanCheckSpecInput[] {
  return checks.map((check) => {
    if ((WATCH_PLAN_TEMPLATE_PR_URL_CHECK_TYPES as readonly string[]).includes(check.type)) {
      return watchPlanCheckSpecSchema.parse({
        type: check.type,
        params: { ...check.params, prUrl },
      });
    }
    return watchPlanCheckSpecSchema.parse(check);
  });
}
