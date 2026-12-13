import { exactCentsSchema } from "../accounting.js";
import { z } from "zod";
import {
  BUDGET_INCIDENT_RESOLUTION_ACTIONS,
  BUDGET_METRICS,
  BUDGET_QUOTA_SCOPE_TYPES,
  BUDGET_QUOTA_WINDOW_KINDS,
  BUDGET_DOLLAR_WINDOW_KINDS,
  BUDGET_SCOPE_TYPES,
  BUDGET_WINDOW_KINDS,
} from "../constants.js";

export const upsertBudgetPolicySchema = z.object({
  scopeType: z.enum(BUDGET_SCOPE_TYPES),
  scopeId: z.string().guid(),
  metric: z.enum(BUDGET_METRICS).optional().default("billed_cents"),
  windowKind: z.enum(BUDGET_WINDOW_KINDS).optional(),
  amount: z.number().int().nonnegative().max(2_147_483_647).optional(),
  reservationCents: exactCentsSchema.optional(),
  warnPercent: z.number().int().min(1).max(99).optional(),
  hardStopEnabled: z.boolean().optional(),
  unpricedUsagePolicy: z.enum(["block", "allow"]).optional(),
  notifyEnabled: z.boolean().optional(),
  isActive: z.boolean().optional(),
}).superRefine((value, ctx) => {
  const metric = value.metric ?? "billed_cents";
  if (metric === "quota_percent") {
    if (!(BUDGET_QUOTA_SCOPE_TYPES as readonly string[]).includes(value.scopeType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A quota_percent policy applies only to a company or an agent scope",
        path: ["scopeType"],
      });
    }
    if (value.windowKind !== undefined && !(BUDGET_QUOTA_WINDOW_KINDS as readonly string[]).includes(value.windowKind)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A quota_percent policy requires a quota_5h or quota_weekly window",
        path: ["windowKind"],
      });
    }
    if (value.windowKind === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "windowKind is required for a quota_percent policy",
        path: ["windowKind"],
      });
    }
    if (value.amount !== undefined && (value.amount < 1 || value.amount > 100)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A quota_percent threshold must be an integer between 1 and 100",
        path: ["amount"],
      });
    }
  } else if (value.windowKind !== undefined && !(BUDGET_DOLLAR_WINDOW_KINDS as readonly string[]).includes(value.windowKind)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "A billed_cents policy requires a calendar_month_utc or lifetime window",
      path: ["windowKind"],
    });
  }
});

export type UpsertBudgetPolicy = z.infer<typeof upsertBudgetPolicySchema>;

export const resolveBudgetIncidentSchema = z.object({
  action: z.enum(BUDGET_INCIDENT_RESOLUTION_ACTIONS),
  amount: z.number().int().nonnegative().max(2_147_483_647).optional(),
  decisionNote: z.string().optional().nullable(),
}).superRefine((value, ctx) => {
  if (value.action === "raise_budget_and_resume" && typeof value.amount !== "number") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "amount is required when raising a budget",
      path: ["amount"],
    });
  }
});

export type ResolveBudgetIncident = z.infer<typeof resolveBudgetIncidentSchema>;
