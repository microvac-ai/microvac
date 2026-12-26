import { compareCents, type BudgetPolicySummary, type BudgetScopeType, type PauseReason } from "@paperclipai/shared";

export type BudgetLimit = {
  metric: string;
  amount: number;
  warnPercent: number;
  isActive: boolean;
  hardStopEnabled: boolean;
  notifyEnabled: boolean;
  unpricedUsagePolicy: string;
};

export type BudgetUsage = {
  totalExact: string;
  unpricedEventCount: number;
  unknownBrowserRunCount: number;
};

export type BudgetScopeState = { name: string; paused: boolean; pauseReason: PauseReason | null };

/** The period that a policy covers: its whole life, or the current UTC month. */
export function budgetWindow(kind: string, now: Date) {
  if (kind === "lifetime") return { start: new Date(0), end: new Date(Date.UTC(9999, 0, 1)) };
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return { start: new Date(Date.UTC(year, month, 1)), end: new Date(Date.UTC(year, month + 1, 1)) };
}

export function warningReached(limit: Pick<BudgetLimit, "amount" | "warnPercent">, totalExact: string) {
  return compareCents(totalExact, Math.ceil((limit.amount * limit.warnPercent) / 100)) >= 0;
}

export function budgetStatusFromObserved(
  totalExact: string,
  amount: number,
  warnPercent: number,
): BudgetPolicySummary["status"] {
  if (amount <= 0) return "ok";
  if (compareCents(totalExact, amount) >= 0) return "hard_stop";
  return warningReached({ amount, warnPercent }, totalExact) ? "warning" : "ok";
}

export function unpricedUsageBlocks(limit: Pick<BudgetLimit, "unpricedUsagePolicy">, usage: BudgetUsage) {
  return limit.unpricedUsagePolicy !== "allow"
    && (usage.unpricedEventCount > 0 || usage.unknownBrowserRunCount > 0);
}

/** Spend reached the limit, or the operator blocks unpriced usage. Only this
 * opens a hard-stop incident, pauses a scope, or stops running work. */
export function hardStopReached(limit: BudgetLimit, usage: BudgetUsage) {
  // The dollar engine (incidents, hard-stop, reservations) only ever enforces
  // billed_cents; a quota_percent policy is read elsewhere (ADR 0031).
  if (limit.metric !== "billed_cents") return false;
  if (!limit.isActive || !limit.hardStopEnabled || limit.amount <= 0) return false;
  return compareCents(usage.totalExact, limit.amount) >= 0 || unpricedUsageBlocks(limit, usage);
}

/** The warning threshold is reached and no hard stop replaces the warning. */
export function softIncidentDue(limit: BudgetLimit, usage: BudgetUsage) {
  return limit.notifyEnabled && warningReached(limit, usage.totalExact)
    && (!limit.hardStopEnabled || compareCents(usage.totalExact, limit.amount) < 0);
}

export function shouldResolveSoftIncident(limit: BudgetLimit, usage: BudgetUsage) {
  return !limit.isActive || !limit.notifyEnabled || !warningReached(limit, usage.totalExact);
}

export function scopePauseBlock(scopeType: BudgetScopeType, scopeId: string, scope: BudgetScopeState, hasPolicies: boolean) {
  if (scopeType !== "agent" && scope.paused && scope.pauseReason !== "budget") {
    return { scopeType, scopeId, scopeName: scope.name, reason: `${scopeType === "company" ? "Company" : "Project"} is paused and cannot start new work.` };
  }
  if (scope.paused && scope.pauseReason === "budget" && !hasPolicies) {
    return { scopeType, scopeId, scopeName: scope.name, reason: "Budget pause requires a policy or an explicit operator resume." };
  }
  return null;
}
