import { describe, expect, it } from "vitest";
import { projectWakeDiagnosticReason } from "./issues.js";

describe("issue wake diagnostics", () => {
  it("preserves the reconciliation-required reason", () => {
    expect(projectWakeDiagnosticReason("execution_reconciliation_required")).toBe(
      "execution_reconciliation_required",
    );
  });

  it.each(["heartbeat.daily_run_limit", "heartbeat.daily_cost_limit", "agent_wip_limit"])(
    "preserves the daily cap refusal reason %s",
    (reason) => {
      expect(projectWakeDiagnosticReason(reason)).toBe(reason);
    },
  );

  it("continues to redact unrecognized reasons", () => {
    expect(projectWakeDiagnosticReason("private-provider-detail")).toBe("other");
  });
});
