// Microvac PR CI monitor CLI (docs/microvac/pr-ci-monitor.md).
// `paperclipai issue monitor-pr <issueId> --pr <url>` schedules a
// `github_pr_checks` monitor, so the agent can end its run instead of polling CI.

import type { Command } from "commander";
import {
  formatPrCiMonitorExternalRef,
  GITHUB_PR_CHECKS_MONITOR_KIND,
  GITHUB_PR_CHECKS_SERVICE_NAME,
  parseGitHubPullRequestUrl,
  parsePrCiMonitorInterval,
  PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS,
  type Issue,
} from "@paperclipai/shared";
import {
  addCommonClientOptions,
  apiPath,
  handleCommandError,
  printOutput,
  resolveCommandContext,
  type BaseClientOptions,
} from "../commands/client/common.js";

interface MonitorPrOptions extends BaseClientOptions {
  pr: string;
  every?: string;
  maxAttempts?: string;
  timeout?: string;
  notes?: string;
  mergeOnGreen?: boolean;
}

/** The monitor keeps working only while the issue is in one of these statuses. */
export const PR_CI_MONITOR_ISSUE_STATUSES = ["in_progress", "in_review"] as const;

export function buildPrCiMonitorPolicy(issue: Pick<Issue, "status" | "executionPolicy">, opts: {
  pr: string; every?: string; maxAttempts?: string; timeout?: string; notes?: string; mergeOnGreen?: boolean; now?: Date;
}) {
  if (!(PR_CI_MONITOR_ISSUE_STATUSES as readonly string[]).includes(issue.status)) {
    throw new Error(
      `Issue status is "${issue.status}". A PR CI monitor needs status in_progress or in_review. ` +
      "Keep the issue open while CI runs; do not set it to done, blocked or todo.",
    );
  }
  const ref = parseGitHubPullRequestUrl(opts.pr);
  if (!ref) throw new Error("--pr must be https://github.com/<owner>/<repo>/pull/<number>");
  const intervalMs = opts.every === undefined ? ref.intervalMs : parsePrCiMonitorInterval(opts.every);
  if (intervalMs === null) throw new Error("--every must be a duration from 1m to 6h, for example 10m");
  const maxAttempts = opts.maxAttempts === undefined ? PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS : Number(opts.maxAttempts);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
    throw new Error("--max-attempts must be an integer from 1 to 100");
  }
  const now = opts.now ?? new Date();
  let timeoutAt: string | null = null;
  if (opts.timeout !== undefined) {
    const timeoutMs = parsePrCiMonitorInterval(opts.timeout);
    if (timeoutMs === null) throw new Error("--timeout must be a duration from 1m to 6h, for example 2h");
    timeoutAt = new Date(now.getTime() + timeoutMs).toISOString();
  }
  const { monitor: _previous, ...policyWithoutMonitor } = (issue.executionPolicy ?? {}) as Record<string, unknown>;
  return {
    ...policyWithoutMonitor,
    mode: (policyWithoutMonitor.mode as string | undefined) ?? "normal",
    commentRequired: (policyWithoutMonitor.commentRequired as boolean | undefined) ?? true,
    stages: (policyWithoutMonitor.stages as unknown[] | undefined) ?? [],
    monitor: {
      nextCheckAt: new Date(now.getTime() + intervalMs).toISOString(),
      notes: opts.notes?.trim() || `Wait for CI on ${ref.url}`,
      scheduledBy: "assignee",
      kind: GITHUB_PR_CHECKS_MONITOR_KIND,
      serviceName: GITHUB_PR_CHECKS_SERVICE_NAME,
      externalRef: formatPrCiMonitorExternalRef({ url: ref.url, intervalMs }),
      timeoutAt,
      maxAttempts,
      recoveryPolicy: "wake_owner",
      // MON-1665: the server merges the PR (merge commit) once CI passed and closes the issue.
      ...(opts.mergeOnGreen ? { mergeOnGreen: true } : {}),
    },
  };
}

export function registerIssueMonitorPrCommand(issue: Command): void {
  addCommonClientOptions(
    issue
      .command("monitor-pr")
      .description("Wake the assignee when the CI of a GitHub pull request finishes (Microvac)")
      .argument("<issueId>", "Issue ID or identifier")
      .requiredOption("--pr <url>", "GitHub pull request URL")
      .option("--every <duration>", "Time between CI checks (1m to 6h)", "10m")
      .option("--max-attempts <n>", "CI checks before a wake with 'still pending'", String(PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS))
      .option("--timeout <duration>", "Wake at this time from now even if CI is still pending (1m to 6h)")
      .option("--notes <text>", "Monitor notes shown on the issue")
      .option("--merge-on-green", "When CI passes, the server merges the PR (merge commit) and closes the issue without a wake")
      .action(async (issueId: string, opts: MonitorPrOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const current = await ctx.api.get<Issue>(apiPath`/api/issues/${issueId}`);
          if (!current) throw new Error(`Issue ${issueId} not found`);
          const executionPolicy = buildPrCiMonitorPolicy(current, opts);
          const updated = await ctx.api.patch<Issue>(apiPath`/api/issues/${current.id}`, { executionPolicy });
          if (ctx.json) {
            printOutput(updated, { json: true });
            return;
          }
          const monitor = executionPolicy.monitor;
          console.log(
            `PR CI monitor set on ${current.identifier ?? current.id}: ${monitor.externalRef}\n` +
            `First check ${monitor.nextCheckAt}; up to ${monitor.maxAttempts} checks. ` +
            (monitor.mergeOnGreen
              ? "End the run now; when CI passes the server merges the PR and closes the issue. It wakes the assignee only if CI fails or the merge is refused."
              : "End the run now; the server wakes the assignee with the CI result."),
          );
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );
}
