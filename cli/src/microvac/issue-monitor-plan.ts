// Microvac watch plan monitor CLI (docs/microvac/watch-plan.md, ADR 0037).
// `paperclipai issue monitor-plan <issueId> --plan <file.json>` arms an
// ad-hoc ordered check list on the issue (PR CI, merge, release workflow on a
// SHA, npm version, URL content, external service) so the agent can end its
// run: the server wakes the assignee only when a check fails or times out
// (MON-1787). `--template <name> --pr <url>` arms a named project template
// instead (MON-1769): the board owns the template's content in the UI; this
// CLI only reads it. A plain `microvac issue monitor-pr` is substituted
// server-side for the project's default template, if it has one (MON-1815,
// `server/src/microvac/watch-plan/default-template.ts`).

import type { Command } from "commander";
import {
  armWatchPlanRequestSchema,
  expandWatchPlanTemplateChecks,
  parseGitHubPullRequestUrl,
  WATCH_PLAN_MONITOR_KIND,
  type Issue,
  type WatchPlanTemplate,
} from "@paperclipai/shared";
import {
  addCommonClientOptions,
  apiPath,
  handleCommandError,
  printOutput,
  resolveCommandContext,
  type BaseClientOptions,
} from "../commands/client/common.js";
import { readTextFile } from "./text-input.js";

interface MonitorPlanOptions extends BaseClientOptions {
  plan?: string;
  template?: string;
  pr?: string;
  notes?: string;
}

/**
 * Resolves `--template <name> --pr <url>` into an arm-ready check list: reads
 * the issue's project template by name and injects the PR URL (ADR 0037
 * "Templates"). The board owns the template's content; this never writes it.
 */
export async function resolveTemplateChecks(
  ctx: { api: { get: <T>(path: string) => Promise<T | null> } },
  issue: Pick<Issue, "projectId" | "identifier" | "id">,
  opts: { template: string; pr?: string },
) {
  if (!opts.pr) throw new Error("--template requires --pr <url> (the template's one parameter)");
  if (!parseGitHubPullRequestUrl(opts.pr)) {
    throw new Error("--pr must look like https://github.com/<owner>/<repo>/pull/<number>");
  }
  if (!issue.projectId) {
    throw new Error(`Issue ${issue.identifier ?? issue.id} has no project; a watch plan template is project-scoped`);
  }
  const page = await ctx.api.get<{ templates: WatchPlanTemplate[] }>(
    apiPath`/api/projects/${issue.projectId}/watch-plan-templates`,
  );
  const template = page?.templates.find((t) => t.name === opts.template);
  if (!template) {
    throw new Error(`No watch plan template named "${opts.template}" for this project`);
  }
  return expandWatchPlanTemplateChecks(template.checks, opts.pr);
}

/** The monitor keeps working only while the issue is in one of these statuses. */
export const WATCH_PLAN_MONITOR_ISSUE_STATUSES = ["in_progress", "in_review"] as const;

/** Throws before arming anything server-side if the issue cannot carry a monitor. */
export function assertWatchPlanIssueStatus(status: string): void {
  if (!(WATCH_PLAN_MONITOR_ISSUE_STATUSES as readonly string[]).includes(status)) {
    throw new Error(
      `Issue status is "${status}". A watch plan needs status in_progress or in_review. ` +
      "Keep the issue open while the plan runs; do not set it to done, blocked or todo.",
    );
  }
}

/** Parses and validates a `--plan` file's JSON body against the check schema. */
export function parseWatchPlanFile(raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`--plan must be valid JSON: ${(err as Error).message}`);
  }
  const result = armWatchPlanRequestSchema.safeParse(parsed);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.length ? issue.path.join(".") : "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid watch plan: ${problems}`);
  }
  return result.data;
}

export function buildWatchPlanMonitorPolicy(
  issue: Pick<Issue, "status" | "executionPolicy">,
  opts: { planId: string; checkCount: number; notes?: string; now?: Date },
) {
  assertWatchPlanIssueStatus(issue.status);
  const now = opts.now ?? new Date();
  const { monitor: _previous, ...policyWithoutMonitor } = (issue.executionPolicy ?? {}) as Record<string, unknown>;
  return {
    ...policyWithoutMonitor,
    mode: (policyWithoutMonitor.mode as string | undefined) ?? "normal",
    commentRequired: (policyWithoutMonitor.commentRequired as boolean | undefined) ?? true,
    stages: (policyWithoutMonitor.stages as unknown[] | undefined) ?? [],
    monitor: {
      // Evaluate the first check right away: no reason to wait once a plan is armed.
      nextCheckAt: now.toISOString(),
      notes: opts.notes?.trim() || `Watch plan: ${opts.checkCount} check(s)`,
      scheduledBy: "assignee",
      kind: WATCH_PLAN_MONITOR_KIND,
      serviceName: "Watch plan",
      externalRef: opts.planId,
      timeoutAt: null,
      maxAttempts: null,
      recoveryPolicy: "wake_owner",
    },
  };
}

export function registerIssueMonitorPlanCommand(issue: Command): void {
  addCommonClientOptions(
    issue
      .command("monitor-plan")
      .description(
        "Arm an ad-hoc or named-template watch plan (CI, merge, workflow, npm, URL, external service); wakes only on trouble (Microvac)",
      )
      .argument("<issueId>", "Issue ID or identifier")
      .option("--plan <file>", "Path to a JSON file with { checks: [...] } (or - for stdin)")
      .option("--template <name>", "Name of the project's watch plan template to arm (requires --pr)")
      .option("--pr <url>", "GitHub pull request URL; the template's one parameter")
      .option("--notes <text>", "Monitor notes shown on the issue")
      .action(async (issueId: string, opts: MonitorPlanOptions) => {
        try {
          if (!opts.plan === !opts.template) {
            throw new Error("Pass exactly one of --plan <file> or --template <name>");
          }
          const ctx = resolveCommandContext(opts);
          const current = await ctx.api.get<Issue>(apiPath`/api/issues/${issueId}`);
          if (!current) throw new Error(`Issue ${issueId} not found`);
          assertWatchPlanIssueStatus(current.status);

          const checks = opts.template
            ? await resolveTemplateChecks(ctx, current, { template: opts.template, pr: opts.pr })
            : parseWatchPlanFile(await readTextFile(opts.plan!)).checks;

          const armed = await ctx.api.post<{ planId: string }>(
            apiPath`/api/issues/${current.id}/watch-plan`,
            { checks },
          );
          if (!armed) throw new Error("The server did not return a watch plan id");
          const executionPolicy = buildWatchPlanMonitorPolicy(current, {
            planId: armed.planId,
            checkCount: checks.length,
            notes: opts.notes,
          });
          const updated = await ctx.api.patch<Issue>(apiPath`/api/issues/${current.id}`, { executionPolicy });
          if (ctx.json) {
            printOutput(updated, { json: true });
            return;
          }
          const checkTypes = checks.map((check) => check.type).join(", ");
          console.log(
            `Watch plan armed on ${current.identifier ?? current.id}: ${armed.planId} ` +
            `(${checks.length} check(s): ${checkTypes}).\n` +
            "End the run now; the server wakes the assignee only if a check fails or times out.",
          );
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );
}
