// Server-side substitution of a project's default watch plan template for a
// plain `monitor-pr` arm (ADR 0037 "Templates", MON-1815 — sub-brick B of
// MON-1769). When the requested executionPolicy arms a plain
// `github_pr_checks` monitor (CLI `monitor-pr`) on a project that has a
// default watch plan template (`microvac_watch_plan_templates.isDefault`),
// the server expands that template with the PR url and arms a `watch_plan`
// monitor instead, so the project's full check list runs without the agent
// typing anything beyond `--pr <url>`. A monitor of any other kind, a
// project without a default template, or an issue with no project, is left
// untouched: the plain PR CI monitor stays available there.
import type { Db } from "@paperclipai/db";
import {
  expandWatchPlanTemplateChecks,
  GITHUB_PR_CHECKS_MONITOR_KIND,
  parseGitHubPullRequestUrl,
  WATCH_PLAN_MONITOR_KIND,
  type IssueExecutionPolicy,
} from "@paperclipai/shared";
import { armWatchPlan } from "./arm.js";
import { getDefaultWatchPlanTemplate } from "./templates.js";
import { activeWatchPlanPlugin } from "./port.js";

export interface SubstituteDefaultWatchPlanTemplateInput {
  companyId: string;
  projectId: string | null | undefined;
  issueId: string;
  policy: IssueExecutionPolicy | null;
}

/**
 * Returns the policy unchanged unless it arms a plain `github_pr_checks`
 * monitor on a project with a default watch plan template, in which case it
 * returns a `watch_plan` monitor running that template's checks (armed
 * through `armWatchPlan`, same as `monitor-plan --template`).
 */
export async function substituteDefaultWatchPlanTemplate(
  db: Db,
  input: SubstituteDefaultWatchPlanTemplateInput,
): Promise<IssueExecutionPolicy | null> {
  if (!activeWatchPlanPlugin()) return input.policy;
  const monitor = input.policy?.monitor;
  if (!monitor || monitor.kind !== GITHUB_PR_CHECKS_MONITOR_KIND) return input.policy;
  if (!input.projectId) return input.policy;

  const ref = parseGitHubPullRequestUrl(monitor.externalRef);
  if (!ref) return input.policy;

  const template = await getDefaultWatchPlanTemplate(db, {
    companyId: input.companyId,
    projectId: input.projectId,
  });
  if (!template) return input.policy;

  const checks = expandWatchPlanTemplateChecks(template.checks, ref.url);
  const { planId } = await armWatchPlan(db, {
    companyId: input.companyId,
    issueId: input.issueId,
    checks,
  });

  return {
    ...(input.policy as IssueExecutionPolicy),
    monitor: {
      nextCheckAt: monitor.nextCheckAt,
      notes: monitor.notes ?? `Watch plan (default template "${template.name}"): ${checks.length} check(s)`,
      scheduledBy: monitor.scheduledBy,
      kind: WATCH_PLAN_MONITOR_KIND,
      serviceName: "Watch plan",
      externalRef: planId,
      timeoutAt: null,
      maxAttempts: null,
      recoveryPolicy: monitor.recoveryPolicy ?? "wake_owner",
    },
  };
}
