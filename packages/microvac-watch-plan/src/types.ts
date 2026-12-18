/**
 * The task-page checklist's read model, copied from `WatchPlanView` in
 * `@paperclipai/shared` (`GET /api/issues/:id/watch-plan`, MON-1818) so this
 * plugin depends on Microvac UI only, the same convention as
 * `packages/microvac-blocked/src/types.ts`.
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
  nextCheckAt: string | null;
  updatedAt: string;
}

export interface GetWatchPlanResponse {
  plan: WatchPlanView | null;
}
