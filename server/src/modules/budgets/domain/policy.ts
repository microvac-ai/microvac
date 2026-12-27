import { centsToUnits, compareCents, type BudgetPolicySummary, type BudgetScopeType, type PauseReason } from "@paperclipai/shared";
import {
  decideAdmission, hardStop, pauseVerdict, warningDue, warningThreshold,
  type PolicyState, type ScopeState, type Verdict,
} from "./decisions.js";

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

/** One scope that the work must pass: the company, the agent or the project. */
export type AdmissionScope = {
  scopeType: BudgetScopeType;
  scopeId: string;
  scope: BudgetScopeState;
  policies: Array<{ policy: BudgetLimit; observed: BudgetUsage }>;
};

export type BudgetBlock = { scopeType: BudgetScopeType; scopeId: string; scopeName: string; reason: string };

function warningCents(limit: Pick<BudgetLimit, "amount" | "warnPercent">) {
  return warningThreshold(BigInt(limit.amount), BigInt(limit.warnPercent)).toString();
}

export function warningReached(limit: Pick<BudgetLimit, "amount" | "warnPercent">, totalExact: string) {
  return compareCents(totalExact, warningCents(limit)) >= 0;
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

function policyState(limit: BudgetLimit, usage: BudgetUsage): PolicyState {
  // The dollar engine (incidents, hard-stop, reservations) only ever enforces
  // billed_cents; a quota_percent policy is read elsewhere (ADR 0031).
  const active = limit.metric === "billed_cents" && limit.isActive;
  return {
    enforced: active && limit.hardStopEnabled,
    notifies: active && limit.notifyEnabled && limit.amount > 0,
    limit: centsToUnits(limit.amount),
    warnAt: centsToUnits(warningCents(limit)),
    spent: centsToUnits(usage.totalExact),
    unpricedBlocks: unpricedUsageBlocks(limit, usage),
  };
}

function scopeState(scopeType: BudgetScopeType, scope: BudgetScopeState, hasPolicies: boolean, policies: PolicyState[]): ScopeState {
  return { isAgent: scopeType === "agent", paused: scope.paused, pausedByBudget: scope.pauseReason === "budget", hasPolicies, policies };
}

/** Spend reached the limit, or the operator blocks unpriced usage. Only this
 * opens a hard-stop incident, pauses a scope, or stops running work. */
export function hardStopReached(limit: BudgetLimit, usage: BudgetUsage) {
  return hardStop(policyState(limit, usage));
}

/** The warning threshold is reached and no hard stop replaces the warning. */
export function softIncidentDue(limit: BudgetLimit, usage: BudgetUsage) {
  return warningDue(policyState(limit, usage));
}

export function shouldResolveSoftIncident(limit: BudgetLimit, usage: BudgetUsage) {
  return !limit.isActive || !limit.notifyEnabled || !warningReached(limit, usage.totalExact);
}

const SCOPE_TITLE: Record<BudgetScopeType, string> = { company: "Company", agent: "Agent", project: "Project" };

function refusalReason(verdict: Exclude<Verdict, "admitted">, scopeType: BudgetScopeType) {
  const title = SCOPE_TITLE[scopeType];
  switch (verdict) {
    case "paused_by_operator":
      return `${title} is paused and cannot start new work.`;
    case "budget_pause_without_policy":
      return "Budget pause requires a policy or an explicit operator resume.";
    case "unpriced_usage":
      return `${title} cannot start work because recorded usage has no reliable price.`;
    case "limit_reached":
      return scopeType === "project"
        ? "Project cannot start work because its budget hard-stop is still exceeded."
        : `${title} is paused because its budget hard-stop was reached.`;
  }
}

function blockFor(verdict: Verdict, scopeType: BudgetScopeType, scopeId: string, scope: BudgetScopeState): BudgetBlock | null {
  if (verdict === "admitted") return null;
  return { scopeType, scopeId, scopeName: scope.name, reason: refusalReason(verdict, scopeType) };
}

export function scopePauseBlock(scopeType: BudgetScopeType, scopeId: string, scope: BudgetScopeState, hasPolicies: boolean) {
  return blockFor(pauseVerdict(scopeState(scopeType, scope, hasPolicies, [])), scopeType, scopeId, scope);
}

/** The first scope that refuses new work, or null when the work can start. */
export function admissionBlock(scopes: AdmissionScope[]): BudgetBlock | null {
  const { verdict, scopeIndex } = decideAdmission(scopes.map(({ scopeType, scope, policies }) =>
    scopeState(scopeType, scope, policies.length > 0, policies.map(({ policy, observed }) => policyState(policy, observed)))));
  const refused = scopes[scopeIndex];
  return refused ? blockFor(verdict, refused.scopeType, refused.scopeId, refused.scope) : null;
}
