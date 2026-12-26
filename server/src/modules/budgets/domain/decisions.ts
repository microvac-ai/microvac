//@ backend dafny

/** The budget decisions, as pure functions. Money is in exact integer units, never a float.
 * Each `//@ ensures` line is proved for every input by `pnpm check:proofs` (ADR 0045). */

export type PolicyState = {
  /** An active dollar policy that has a hard stop. */
  enforced: boolean;
  /** An active dollar policy that has a limit and sends warnings. */
  notifies: boolean;
  limit: bigint;
  warnAt: bigint;
  spent: bigint;
  /** Usage without a reliable price exists, and the operator does not allow it. */
  unpricedBlocks: boolean;
};

export type ScopeState = {
  isAgent: boolean;
  paused: boolean;
  pausedByBudget: boolean;
  hasPolicies: boolean;
  policies: PolicyState[];
};

export type Verdict = "admitted" | "paused_by_operator" | "budget_pause_without_policy" | "unpriced_usage" | "limit_reached";

export type Admission = { verdict: Verdict; scopeIndex: number };

/** The warning threshold, rounded up to a whole cent. */
export function warningThreshold(limitCents: bigint, warnPercent: bigint): bigint {
  //@ verify
  //@ requires limitCents >= 0n && warnPercent >= 0n
  //@ ensures \result * 100n >= limitCents * warnPercent
  //@ ensures \result * 100n < limitCents * warnPercent + 100n
  return (limitCents * warnPercent + 99n) / 100n;
}

export function hardStop(policy: PolicyState): boolean {
  //@ verify
  //@ ensures \result ==> policy.enforced && policy.limit > 0n
  //@ ensures policy.enforced && policy.limit > 0n && policy.spent >= policy.limit ==> \result
  return policy.enforced && policy.limit > 0n && (policy.spent >= policy.limit || policy.unpricedBlocks);
}

/** A hard stop replaces the warning: both are never due together. */
export function warningDue(policy: PolicyState): boolean {
  //@ verify
  //@ ensures \result ==> !hardStop(policy)
  //@ ensures \result ==> policy.spent >= policy.warnAt
  return policy.notifies && policy.spent >= policy.warnAt && !hardStop(policy);
}

export function policyVerdict(policy: PolicyState): Verdict {
  //@ verify
  //@ ensures \result === "admitted" <==> !hardStop(policy)
  //@ ensures \result === "limit_reached" ==> policy.spent >= policy.limit
  //@ ensures \result === "unpriced_usage" ==> policy.unpricedBlocks
  if (!hardStop(policy)) return "admitted";
  return policy.unpricedBlocks ? "unpriced_usage" : "limit_reached";
}

/** A pause that the budget policies cannot release. The agent lifecycle owns the other pauses of an agent. */
export function pauseVerdict(scope: ScopeState): Verdict {
  //@ verify
  //@ ensures !scope.paused ==> \result === "admitted"
  //@ ensures scope.paused && !scope.isAgent && !scope.pausedByBudget ==> \result === "paused_by_operator"
  //@ ensures scope.paused && scope.pausedByBudget && scope.hasPolicies ==> \result === "admitted"
  if (scope.paused && !scope.pausedByBudget && !scope.isAgent) return "paused_by_operator";
  if (scope.paused && scope.pausedByBudget && !scope.hasPolicies) return "budget_pause_without_policy";
  return "admitted";
}

/** True when neither a pause nor a policy of the scope refuses work. */
export function scopeOpen(scope: ScopeState): boolean {
  //@ verify
  //@ ensures \result <==> pauseVerdict(scope) === "admitted" && forall(k, 0 <= k && k < scope.policies.length ==> !hardStop(scope.policies[k]))
  return pauseVerdict(scope) === "admitted" && scope.policies.every((policy) => !hardStop(policy));
}

export function scopeVerdict(scope: ScopeState): Verdict {
  //@ verify
  //@ ensures \result === "admitted" <==> scopeOpen(scope)
  const pause = pauseVerdict(scope);
  if (pause !== "admitted") return pause;
  let i = 0;
  while (i < scope.policies.length) {
    //@ invariant 0 <= i && i <= scope.policies.length
    //@ invariant forall(k, 0 <= k && k < i ==> !hardStop(scope.policies[k]))
    //@ decreases scope.policies.length - i
    const verdict = policyVerdict(scope.policies[i]);
    if (verdict !== "admitted") return verdict;
    i = i + 1;
  }
  return "admitted";
}

/** Work starts only when every scope is open. A refusal names the first scope that is not. */
export function decideAdmission(scopes: ScopeState[]): Admission {
  //@ verify
  //@ ensures \result.verdict === "admitted" <==> forall(k, 0 <= k && k < scopes.length ==> scopeOpen(scopes[k]))
  //@ ensures \result.verdict !== "admitted" ==> 0 <= \result.scopeIndex && \result.scopeIndex < scopes.length && !scopeOpen(scopes[\result.scopeIndex])
  let i = 0;
  while (i < scopes.length) {
    //@ invariant 0 <= i && i <= scopes.length
    //@ invariant forall(k, 0 <= k && k < i ==> scopeOpen(scopes[k]))
    //@ decreases scopes.length - i
    const verdict = scopeVerdict(scopes[i]);
    if (verdict !== "admitted") return { verdict: verdict, scopeIndex: i };
    i = i + 1;
  }
  return { verdict: "admitted", scopeIndex: -1 };
}
