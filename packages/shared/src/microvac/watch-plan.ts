/**
 * Watch plan monitor (ADR 0037, MON-1768): an issue monitor of kind
 * `watch_plan` walks an ordered list of checks (PR CI, merge, release
 * workflow on a SHA, npm version...) and wakes the assignee only when
 * one fails or times out. `executionPolicy.monitor.externalRef` holds the id
 * of the plugin-owned `microvac_watch_plans` row that carries the plan and
 * its checks; the kind is registered at runtime by the trusted in-process
 * `watch-plan` plugin through the core monitor-kind registry (MON-1767), not
 * listed in `ISSUE_EXECUTION_MONITOR_KINDS`.
 */
import { z } from "zod";
import { issueExecutionMonitorMatchSchema } from "../validators/issue.js";

export const WATCH_PLAN_MONITOR_KIND = "watch_plan" as const;

/**
 * The check types a watch plan can walk through (ADR 0037; `workflow_on_sha`
 * and `npm_version` MON-1786; `http_content_match` and `external_service`
 * MON-1787). Kept in sync with the deciders wired in
 * `server/src/services/heartbeat/scheduling.ts`.
 */
export const WATCH_PLAN_CHECK_TYPES = [
  "pr_ci",
  "pr_merge",
  "workflow_on_sha",
  "npm_version",
  "http_content_match",
  "external_service",
] as const;
export type WatchPlanCheckType = (typeof WATCH_PLAN_CHECK_TYPES)[number];

const prUrlSchema = z.string().trim().min(1).max(500);

const watchPlanPrCiCheckSchema = z.object({
  type: z.literal("pr_ci"),
  params: z.object({
    prUrl: prUrlSchema,
    maxAttempts: z.number().int().positive().max(100).optional(),
    timeoutAt: z.string().datetime().optional(),
  }).strict(),
}).strict();

const watchPlanPrMergeCheckSchema = z.object({
  type: z.literal("pr_merge"),
  params: z.object({ prUrl: prUrlSchema }).strict(),
}).strict();

const watchPlanWorkflowOnShaCheckSchema = z.object({
  type: z.literal("workflow_on_sha"),
  params: z.object({
    prUrl: prUrlSchema,
    workflowName: z.string().trim().min(1).max(200),
    branch: z.string().trim().min(1).max(200),
    appearTimeoutMs: z.number().int().positive().optional(),
    completeTimeoutMs: z.number().int().positive().optional(),
    intervalMs: z.number().int().positive().optional(),
  }).strict(),
}).strict();

const watchPlanNpmVersionCheckSchema = z.object({
  type: z.literal("npm_version"),
  params: z.object({
    prUrl: prUrlSchema,
    package: z.string().trim().min(1).max(214),
    distTag: z.string().trim().min(1).max(100),
    tagPrefix: z.string().trim().min(1).max(50).optional(),
    versionTimeoutMs: z.number().int().positive().optional(),
    intervalMs: z.number().int().positive().optional(),
  }).strict(),
}).strict();

const watchPlanHttpContentMatchCheckSchema = z.object({
  type: z.literal("http_content_match"),
  params: z.object({
    url: z.string().trim().min(1).max(2000),
    match: issueExecutionMonitorMatchSchema,
    maxAttempts: z.number().int().positive().max(100).optional(),
    timeoutAt: z.string().datetime().optional(),
  }).strict(),
}).strict();

const watchPlanExternalServiceCheckSchema = z.object({
  type: z.literal("external_service"),
  params: z.object({
    serviceName: z.string().trim().min(1).max(120),
    notes: z.string().trim().min(1).max(500).optional(),
  }).strict(),
}).strict();

/** One check in an ad-hoc watch plan list (CLI `microvac issue monitor-plan`, MON-1787). */
export const watchPlanCheckSpecSchema = z.discriminatedUnion("type", [
  watchPlanPrCiCheckSchema,
  watchPlanPrMergeCheckSchema,
  watchPlanWorkflowOnShaCheckSchema,
  watchPlanNpmVersionCheckSchema,
  watchPlanHttpContentMatchCheckSchema,
  watchPlanExternalServiceCheckSchema,
]);

export type WatchPlanCheckSpecInput = z.infer<typeof watchPlanCheckSpecSchema>;

/**
 * The body of `POST /api/issues/:id/watch-plan` (CLI `microvac issue
 * monitor-plan <issueId> --plan <file.json>`, MON-1787): an ordered, ad-hoc
 * check list. Named per-project templates live in `watch-plan-templates.ts`
 * (MON-1769, ADR 0037's "Templates" decision); the server does not yet
 * substitute a project's default template for a plain `monitor-pr` arm
 * (follow-up ticket).
 */
export const armWatchPlanRequestSchema = z.object({
  checks: z.array(watchPlanCheckSpecSchema).min(1).max(20),
}).strict();

export type ArmWatchPlanRequest = z.infer<typeof armWatchPlanRequestSchema>;

/**
 * The body of `GET /api/issues/:id/watch-plan` (MON-1818): the task-page
 * checklist slot's read model for the issue's active or most recent watch
 * plan. Mirrors `WatchPlanRow`/`WatchPlanCheckRecord` (`@paperclipai/db`)
 * without re-exposing `params`/`attempts` (internal check inputs and retry
 * history the checklist does not show); `nextCheckAt` comes from the issue's
 * own monitor column (`issues.monitorNextCheckAt`), not the plan row.
 */
export type WatchPlanViewCheckStatus = "pending" | "passed" | "failed" | "reset";
export type WatchPlanViewStatus = "running" | "paused" | "passed" | "failed";

export interface WatchPlanViewCheck {
  type: string;
  status: WatchPlanViewCheckStatus;
}

export interface WatchPlanView {
  status: WatchPlanViewStatus;
  currentCheckIndex: number;
  checks: WatchPlanViewCheck[];
  pausedReason: string | null;
  headSha: string | null;
  /** When the next check runs; null once the plan is no longer `running`. */
  nextCheckAt: string | null;
  updatedAt: string;
}

export interface GetWatchPlanResponse {
  /** `null` when the issue has no watch plan armed. */
  plan: WatchPlanView | null;
}
