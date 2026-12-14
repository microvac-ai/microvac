// Microvac probe/external-service monitor CLI (docs/microvac/probe-monitors.md,
// MON-1734). `monitor-pr` only covers `github_pr_checks`; this command exposes
// the two other script-evaluated monitor kinds so an agent can end its run
// instead of polling: `github_workflow_run` for a GitHub Actions run outside a
// PR, and `external_service` for any other external condition (for example an
// npm publication) that the server cannot verify itself.

import type { Command } from "commander";
import {
  formatProbeMonitorExternalRef,
  GITHUB_WORKFLOW_RUN_MONITOR_KIND,
  GITHUB_WORKFLOW_RUN_SERVICE_NAME,
  parseGitHubWorkflowRunUrl,
  PROBE_MONITOR_DEFAULT_INTERVAL_MS,
  PROBE_MONITOR_DEFAULT_MAX_ATTEMPTS,
  PROBE_MONITOR_MAX_INTERVAL_MS,
  PROBE_MONITOR_MIN_INTERVAL_MS,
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

/** The monitor keeps working only while the issue is in one of these statuses. */
export const PROBE_MONITOR_ISSUE_STATUSES = ["in_progress", "in_review"] as const;

/** `external_service` has no script-verified condition: a 60 minute floor keeps it from starting an agent run just to re-check a status (docs/microvac/probe-monitors.md). */
export const EXTERNAL_SERVICE_MONITOR_MIN_INTERVAL_MS = 60 * 60_000;
export const EXTERNAL_SERVICE_MONITOR_MAX_INTERVAL_MS = 24 * 60 * 60_000;
export const EXTERNAL_SERVICE_MONITOR_DEFAULT_MAX_ATTEMPTS = 4;

interface MonitorProbeOptions extends BaseClientOptions {
  kind: string;
  run?: string;
  service?: string;
  externalRef?: string;
  every?: string;
  in?: string;
  maxAttempts?: string;
  timeout?: string;
  notes?: string;
}

/** Parse a duration such as `90s`, `10m`, `2h` or a bare number of minutes, bounded to [minMs, maxMs]. */
export function parseMonitorDuration(value: string, minMs: number, maxMs: number): number | null {
  const match = /^(\d+)\s*(s|m|h)?$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  const ms = amount * (unit === "s" ? 1000 : unit === "h" ? 3_600_000 : 60_000);
  if (ms < minMs || ms > maxMs) return null;
  return ms;
}

function assertIssueOpen(issue: Pick<Issue, "status">): void {
  if (!(PROBE_MONITOR_ISSUE_STATUSES as readonly string[]).includes(issue.status)) {
    throw new Error(
      `Issue status is "${issue.status}". A monitor needs status in_progress or in_review. ` +
      "Keep the issue open while the external condition is pending; do not set it to done, blocked or todo.",
    );
  }
}

function buildGithubWorkflowRunMonitorPolicy(
  issue: Pick<Issue, "status" | "executionPolicy">,
  opts: { run: string; every?: string; maxAttempts?: string; timeout?: string; notes?: string; now?: Date },
) {
  assertIssueOpen(issue);
  const ref = parseGitHubWorkflowRunUrl(opts.run);
  if (!ref) throw new Error("--run must be https://github.com/<owner>/<repo>/actions/runs/<id>");
  const intervalMs = opts.every === undefined
    ? ref.intervalMs
    : parseMonitorDuration(opts.every, PROBE_MONITOR_MIN_INTERVAL_MS, PROBE_MONITOR_MAX_INTERVAL_MS);
  if (intervalMs === null) throw new Error("--every must be a duration from 1m to 6h, for example 5m");
  const maxAttempts = opts.maxAttempts === undefined ? PROBE_MONITOR_DEFAULT_MAX_ATTEMPTS : Number(opts.maxAttempts);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
    throw new Error("--max-attempts must be an integer from 1 to 100");
  }
  const now = opts.now ?? new Date();
  let timeoutAt: string | null = null;
  if (opts.timeout !== undefined) {
    const timeoutMs = parseMonitorDuration(opts.timeout, PROBE_MONITOR_MIN_INTERVAL_MS, PROBE_MONITOR_MAX_INTERVAL_MS);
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
      notes: opts.notes?.trim() || `Wait for GitHub Actions run ${ref.url}`,
      scheduledBy: "assignee",
      kind: GITHUB_WORKFLOW_RUN_MONITOR_KIND,
      serviceName: GITHUB_WORKFLOW_RUN_SERVICE_NAME,
      externalRef: formatProbeMonitorExternalRef({ url: ref.url, intervalMs }),
      timeoutAt,
      maxAttempts,
      recoveryPolicy: "wake_owner",
    },
  };
}

function buildExternalServiceMonitorPolicy(
  issue: Pick<Issue, "status" | "executionPolicy">,
  opts: { service: string; externalRef?: string; nextCheckIn?: string; maxAttempts?: string; timeout?: string; notes?: string; now?: Date },
) {
  assertIssueOpen(issue);
  const service = opts.service.trim();
  if (!service) throw new Error("--service must not be empty");
  const now = opts.now ?? new Date();
  const inMs = opts.nextCheckIn === undefined
    ? EXTERNAL_SERVICE_MONITOR_MIN_INTERVAL_MS
    : parseMonitorDuration(opts.nextCheckIn, EXTERNAL_SERVICE_MONITOR_MIN_INTERVAL_MS, EXTERNAL_SERVICE_MONITOR_MAX_INTERVAL_MS);
  if (inMs === null) {
    throw new Error(
      "--in must be a duration from 60m to 24h: an external_service monitor is not script-verified, so it only " +
      "starts an agent run to re-check (docs/microvac/probe-monitors.md); use github_workflow_run or " +
      "http_content_match instead when the condition can be checked by the server.",
    );
  }
  const maxAttempts = opts.maxAttempts === undefined ? EXTERNAL_SERVICE_MONITOR_DEFAULT_MAX_ATTEMPTS : Number(opts.maxAttempts);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
    throw new Error("--max-attempts must be an integer from 1 to 100");
  }
  let timeoutAt: string | null = null;
  if (opts.timeout !== undefined) {
    const timeoutMs = parseMonitorDuration(opts.timeout, EXTERNAL_SERVICE_MONITOR_MIN_INTERVAL_MS, EXTERNAL_SERVICE_MONITOR_MAX_INTERVAL_MS);
    if (timeoutMs === null) throw new Error("--timeout must be a duration from 60m to 24h, for example 6h");
    timeoutAt = new Date(now.getTime() + timeoutMs).toISOString();
  }
  const { monitor: _previous, ...policyWithoutMonitor } = (issue.executionPolicy ?? {}) as Record<string, unknown>;
  return {
    ...policyWithoutMonitor,
    mode: (policyWithoutMonitor.mode as string | undefined) ?? "normal",
    commentRequired: (policyWithoutMonitor.commentRequired as boolean | undefined) ?? true,
    stages: (policyWithoutMonitor.stages as unknown[] | undefined) ?? [],
    monitor: {
      nextCheckAt: new Date(now.getTime() + inMs).toISOString(),
      notes: opts.notes?.trim() || `Wait for ${service}`,
      scheduledBy: "assignee",
      kind: "external_service",
      serviceName: service,
      externalRef: opts.externalRef?.trim() || null,
      timeoutAt,
      maxAttempts,
      recoveryPolicy: "wake_owner",
    },
  };
}

export function buildProbeMonitorPolicy(
  issue: Pick<Issue, "status" | "executionPolicy">,
  opts: MonitorProbeOptions & { now?: Date },
) {
  if (opts.kind === GITHUB_WORKFLOW_RUN_MONITOR_KIND) {
    if (!opts.run) throw new Error("--run is required for --kind github_workflow_run");
    return buildGithubWorkflowRunMonitorPolicy(issue, {
      run: opts.run, every: opts.every, maxAttempts: opts.maxAttempts, timeout: opts.timeout, notes: opts.notes, now: opts.now,
    });
  }
  if (opts.kind === "external_service") {
    if (!opts.service) throw new Error("--service is required for --kind external_service");
    return buildExternalServiceMonitorPolicy(issue, {
      service: opts.service, externalRef: opts.externalRef, nextCheckIn: opts.in, maxAttempts: opts.maxAttempts, timeout: opts.timeout, notes: opts.notes, now: opts.now,
    });
  }
  throw new Error(`--kind must be ${GITHUB_WORKFLOW_RUN_MONITOR_KIND} or external_service`);
}

export function registerIssueMonitorProbeCommand(issue: Command): void {
  addCommonClientOptions(
    issue
      .command("monitor-probe")
      .description("Wake the assignee when a GitHub Actions run or another external condition finishes (Microvac)")
      .argument("<issueId>", "Issue ID or identifier")
      .requiredOption("--kind <kind>", "Monitor kind: github_workflow_run or external_service")
      .option("--run <url>", "GitHub Actions run URL (github_workflow_run)")
      .option("--service <name>", "External service name shown on the issue (external_service)")
      .option("--external-ref <text>", "Freeform reference for the external condition (external_service), e.g. a release URL")
      .option("--every <duration>", "Time between checks (github_workflow_run: 1m to 6h)", "5m")
      .option("--in <duration>", "Time until the first check (external_service: 60m to 24h)")
      .option("--max-attempts <n>", "Checks before a wake with 'still pending'")
      .option("--timeout <duration>", "Wake at this time from now even if still pending")
      .option("--notes <text>", "Monitor notes shown on the issue")
      .action(async (issueId: string, opts: MonitorProbeOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const current = await ctx.api.get<Issue>(apiPath`/api/issues/${issueId}`);
          if (!current) throw new Error(`Issue ${issueId} not found`);
          const executionPolicy = buildProbeMonitorPolicy(current, opts);
          const updated = await ctx.api.patch<Issue>(apiPath`/api/issues/${current.id}`, { executionPolicy });
          if (ctx.json) {
            printOutput(updated, { json: true });
            return;
          }
          const monitor = executionPolicy.monitor;
          console.log(
            `${monitor.kind} monitor set on ${current.identifier ?? current.id}: ${monitor.serviceName ?? monitor.externalRef}\n` +
            `First check ${monitor.nextCheckAt}; up to ${monitor.maxAttempts} checks. End the run now; the server wakes the assignee with the result.`,
          );
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );
}
