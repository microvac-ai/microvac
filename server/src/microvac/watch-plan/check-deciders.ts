// Watch plan check deciders (ADR 0037 / MON-1768): map each check `type` to a
// `WatchPlanCheckDecision`. v1 ships only `pr_ci`, reusing the existing PR CI
// monitor's decision logic (`decidePrCiMonitor`) read-only (`mergeOnGreen` is
// always false here: merging is its own `pr_merge` check type, MON-1785). The
// flake-retry budget ("1 automatic re-run of failed jobs per head SHA before
// waking") and the `pr_merge`/`workflow_on_sha`/`npm_version`/probe deciders
// are not in this file yet (MON-1785, MON-1768-C, MON-1768-D).
import { decidePrCiMonitor, type PrCiCredential } from "../pr-ci-monitor/decide.js";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import type { WatchPlanCheckDecision } from "./engine.js";

export interface WatchPlanCheckDeciderInput {
  companyId: string;
  issueId: string;
  params: Record<string, unknown>;
  nextAttemptCount: number;
  now: Date;
  manual: boolean;
}

export type WatchPlanCheckDecider = (input: WatchPlanCheckDeciderInput) => Promise<WatchPlanCheckDecision>;

export interface PrCiCheckDeciderDeps {
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
}

function readPrUrl(params: Record<string, unknown>): string | null {
  const value = params.prUrl;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readMaxAttempts(params: Record<string, unknown>): number | null {
  const value = params.maxAttempts;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readTimeoutAt(params: Record<string, unknown>): string | null {
  const value = params.timeoutAt;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The `pr_ci` check: waits for the PR's CI to finish, then hands its head SHA downstream. */
export function createPrCiCheckDecider(deps: PrCiCheckDeciderDeps): WatchPlanCheckDecider {
  return async (input) => {
    const decision = await decidePrCiMonitor({
      externalRef: readPrUrl(input.params),
      nextAttemptCount: input.nextAttemptCount,
      maxAttempts: readMaxAttempts(input.params),
      timeoutAt: readTimeoutAt(input.params),
      now: input.now,
      manual: input.manual,
      mergeOnGreen: false,
      resolveCredential: () => deps.resolveCredential(input.companyId, input.issueId),
      fetch: deps.fetch,
    });
    if (decision.action === "reschedule") {
      return { outcome: "pending", nextCheckAt: decision.nextCheckAt, note: decision.context.summary };
    }
    // `action` is "wake" here: `mergeOnGreen: false` never yields "merged".
    switch (decision.context.status) {
      case "passed":
      case "merged":
        return { outcome: "passed", outputs: { headSha: decision.context.headSha }, note: decision.context.summary };
      case "failed":
      case "closed":
      case "unchecked":
        return { outcome: "failed", reason: decision.context.summary };
      case "pending":
        // The reschedule budget or timeout is spent and CI is still pending.
        return { outcome: "failed", reason: decision.context.summary };
    }
  };
}
