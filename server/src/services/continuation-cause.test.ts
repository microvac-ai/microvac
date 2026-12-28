import { describe, expect, it } from "vitest";
import {
  canContinueRecoveryRunAutomatically,
  continuesAutomatically,
  isPersonOwnedFailureCode,
  isSystemOwnedFailureCode,
} from "./continuation-cause.js";

// MON-2135: a `quota_budget_wait` cancellation already has its own bounded
// retry, computed by quota-budget-admission.ts from the real quota reading
// (poll interval or window reset). It must never also be classified as a
// generic system-owned failure the recovery sweep continues on its own much
// faster cadence: that produced a retry storm on MON-2119 (seven cancelled
// runs in under two minutes, 15-17s apart) that raced ahead of, and ignored,
// the quota-aware retryAt.
describe("continuation-cause: quota_budget_wait", () => {
  it("is treated as a person/provider-owned wait, not a system-owned failure", () => {
    expect(isPersonOwnedFailureCode("quota_budget_wait")).toBe(true);
    expect(isSystemOwnedFailureCode("quota_budget_wait")).toBe(false);
  });

  it("is never auto-continued by the generic recovery sweep, even once retried", () => {
    const cancelledOnce = {
      status: "cancelled" as const,
      errorCode: "quota_budget_wait",
      error: "This agent's quota budget is at or over its threshold for its 5h window.",
      retryOfRunId: null,
      scheduledRetryReason: null,
      contextSnapshot: {},
      runnerProfileJson: null,
      resultJson: {
        executionRecovery: { kind: "ai_connection_wait", providerWorkStarted: false },
        cancellation: { source: "control_plane", expected: true, initiator: { type: "system" } },
      },
    };
    expect(continuesAutomatically(cancelledOnce)).toBe(false);
    expect(canContinueRecoveryRunAutomatically(cancelledOnce)).toBe(false);

    // Even after quota-budget-admission.ts's own bounded retry chains a
    // successor run (retryOfRunId set), the generic sweep must still defer
    // to the quota-specific schedule instead of racing it.
    const chainedRetry = { ...cancelledOnce, retryOfRunId: "11111111-1111-1111-1111-111111111111" };
    expect(continuesAutomatically(chainedRetry)).toBe(false);
    expect(canContinueRecoveryRunAutomatically(chainedRetry)).toBe(false);
  });

  it("still auto-continues a genuine system-owned failure (regression guard)", () => {
    const processLost = {
      status: "failed" as const,
      errorCode: "process_lost",
      error: null,
      retryOfRunId: "11111111-1111-1111-1111-111111111111",
      scheduledRetryReason: null,
      contextSnapshot: {},
      runnerProfileJson: null,
      resultJson: {},
    };
    expect(continuesAutomatically(processLost)).toBe(true);
  });
});
