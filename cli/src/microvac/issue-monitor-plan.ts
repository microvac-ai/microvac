// Microvac watch plan monitor CLI (docs/microvac/watch-plan.md, ADR 0037).
// `paperclipai issue monitor-plan <issueId> --plan <file.json>` arms an
// ad-hoc ordered check list on the issue (PR CI, merge, release workflow on a
// SHA, npm version, URL content, external service) so the agent can end its
// run: the server wakes the assignee only when a check fails or times out
// (MON-1787). No per-project default template exists yet (ADR 0037).

import type { Command } from "commander";
import { armWatchPlanRequestSchema, WATCH_PLAN_MONITOR_KIND, type Issue } from "@paperclipai/shared";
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
  plan: string;
  notes?: string;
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
        "Arm an ad-hoc watch plan (CI, merge, workflow, npm, URL, external service); wakes only on trouble (Microvac)",
      )
      .argument("<issueId>", "Issue ID or identifier")
      .requiredOption("--plan <file>", "Path to a JSON file with { checks: [...] } (or - for stdin)")
      .option("--notes <text>", "Monitor notes shown on the issue")
      .action(async (issueId: string, opts: MonitorPlanOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const raw = await readTextFile(opts.plan);
          const plan = parseWatchPlanFile(raw);
          const current = await ctx.api.get<Issue>(apiPath`/api/issues/${issueId}`);
          if (!current) throw new Error(`Issue ${issueId} not found`);
          assertWatchPlanIssueStatus(current.status);
          const armed = await ctx.api.post<{ planId: string }>(
            apiPath`/api/issues/${current.id}/watch-plan`,
            { checks: plan.checks },
          );
          if (!armed) throw new Error("The server did not return a watch plan id");
          const executionPolicy = buildWatchPlanMonitorPolicy(current, {
            planId: armed.planId,
            checkCount: plan.checks.length,
            notes: opts.notes,
          });
          const updated = await ctx.api.patch<Issue>(apiPath`/api/issues/${current.id}`, { executionPolicy });
          if (ctx.json) {
            printOutput(updated, { json: true });
            return;
          }
          const checkTypes = plan.checks.map((check) => check.type).join(", ");
          console.log(
            `Watch plan armed on ${current.identifier ?? current.id}: ${armed.planId} ` +
            `(${plan.checks.length} check(s): ${checkTypes}).\n` +
            "End the run now; the server wakes the assignee only if a check fails or times out.",
          );
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );
}
