import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { upsertBudgetPolicySchema } from "./budget.js";

const scopeId = randomUUID();

function quotaInput(overrides: Record<string, unknown> = {}) {
  return {
    scopeType: "agent",
    scopeId,
    metric: "quota_percent",
    windowKind: "quota_5h",
    amount: 60,
    ...overrides,
  };
}

describe("upsertBudgetPolicySchema quota_percent", () => {
  it("accepts an integer threshold between 1 and 100", () => {
    for (const amount of [1, 60, 100]) {
      const result = upsertBudgetPolicySchema.safeParse(quotaInput({ amount }));
      expect(result.success, `amount ${amount} should be accepted`).toBe(true);
    }
  });

  it("accepts the company scope as the entreprise default", () => {
    const result = upsertBudgetPolicySchema.safeParse(
      quotaInput({ scopeType: "company", scopeId }),
    );
    expect(result.success).toBe(true);
  });

  it("rejects a zero threshold", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ amount: 0 }));
    expect(result.success).toBe(false);
  });

  it("rejects a threshold above 100", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ amount: 101 }));
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer threshold", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ amount: 60.5 }));
    expect(result.success).toBe(false);
  });

  it("rejects a dollar window (calendar_month_utc) for quota_percent", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ windowKind: "calendar_month_utc" }));
    expect(result.success).toBe(false);
  });

  it("rejects a dollar window (lifetime) for quota_percent", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ windowKind: "lifetime" }));
    expect(result.success).toBe(false);
  });

  it("rejects a project scope for quota_percent", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ scopeType: "project" }));
    expect(result.success).toBe(false);
  });

  it("requires windowKind for quota_percent", () => {
    const { windowKind: _omit, ...withoutWindow } = quotaInput();
    const result = upsertBudgetPolicySchema.safeParse(withoutWindow);
    expect(result.success).toBe(false);
  });

  it("accepts the quota_weekly window", () => {
    const result = upsertBudgetPolicySchema.safeParse(quotaInput({ windowKind: "quota_weekly" }));
    expect(result.success).toBe(true);
  });
});

describe("upsertBudgetPolicySchema billed_cents", () => {
  it("rejects a quota window (quota_5h) for billed_cents", () => {
    const result = upsertBudgetPolicySchema.safeParse({
      scopeType: "company",
      scopeId,
      metric: "billed_cents",
      windowKind: "quota_5h",
      amount: 10_000,
    });
    expect(result.success).toBe(false);
  });

  it("still allows a project scope for billed_cents", () => {
    const result = upsertBudgetPolicySchema.safeParse({
      scopeType: "project",
      scopeId,
      metric: "billed_cents",
      windowKind: "lifetime",
      amount: 10_000,
    });
    expect(result.success).toBe(true);
  });

  it("accepts an omitted windowKind for billed_cents (defaulted downstream)", () => {
    const result = upsertBudgetPolicySchema.safeParse({
      scopeType: "company",
      scopeId,
      amount: 10_000,
    });
    expect(result.success).toBe(true);
  });
});
