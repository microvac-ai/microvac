// Watch plan arming (ADR 0037 / MON-1768, MON-1787): server-side validation
// and creation of the `microvac_watch_plans` row a `watch_plan` monitor walks
// through (CLI `microvac issue monitor-plan`, route `POST
// /api/issues/:id/watch-plan`). One plan per issue (unique index on
// `issueId`): arming again replaces the existing row in place, the same way
// re-arming a `github_pr_checks` monitor replaces its policy in place.
import { and, eq } from "drizzle-orm";
import { microvacWatchPlans, type Db, type NewWatchPlanRow } from "@paperclipai/db";
import type { ArmWatchPlanRequest } from "@paperclipai/shared";
import { initWatchPlan, type WatchPlanCheckSpec } from "./engine.js";

export interface ArmWatchPlanInput {
  companyId: string;
  issueId: string;
  checks: ArmWatchPlanRequest["checks"];
  now?: Date;
}

export interface ArmWatchPlanResult {
  planId: string;
}

/** Creates or replaces the issue's watch plan row, pinned to its first check. */
export async function armWatchPlan(db: Db, input: ArmWatchPlanInput): Promise<ArmWatchPlanResult> {
  const specs: WatchPlanCheckSpec[] = input.checks.map((check) => ({ type: check.type, params: check.params }));
  const state = initWatchPlan(specs);
  const now = input.now ?? new Date();

  const [existing] = await db
    .select({ id: microvacWatchPlans.id })
    .from(microvacWatchPlans)
    .where(and(eq(microvacWatchPlans.issueId, input.issueId), eq(microvacWatchPlans.companyId, input.companyId)))
    .limit(1);

  if (existing) {
    await db.update(microvacWatchPlans).set({
      status: state.status,
      currentCheckIndex: state.currentCheckIndex,
      checks: state.checks,
      outputs: state.outputs,
      headSha: state.headSha,
      pausedReason: state.pausedReason,
      updatedAt: now,
    }).where(eq(microvacWatchPlans.id, existing.id));
    return { planId: existing.id };
  }

  const row: NewWatchPlanRow = {
    companyId: input.companyId,
    issueId: input.issueId,
    status: state.status,
    currentCheckIndex: state.currentCheckIndex,
    checks: state.checks,
    outputs: state.outputs,
    headSha: state.headSha,
    pausedReason: state.pausedReason,
  };
  const [inserted] = await db.insert(microvacWatchPlans).values(row).returning({ id: microvacWatchPlans.id });
  if (!inserted) throw new Error("Could not create the watch plan row");
  return { planId: inserted.id };
}
