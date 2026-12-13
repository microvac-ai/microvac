import { describe, expect, it } from "vitest";
import type { ProviderQuotaResult } from "@paperclipai/shared";
import {
  classifyQuotaWindowKind,
  effectiveQuotaThreshold,
  providerForAdapterType,
  quotaWindowReading,
  validateQuotaThresholdInput,
} from "./quota-budget";

describe("providerForAdapterType", () => {
  it("maps known local adapters to their provider quota slug", () => {
    expect(providerForAdapterType("claude_local")).toBe("anthropic");
    expect(providerForAdapterType("codex_local")).toBe("openai");
  });

  it("falls back to the adapter type itself for unknown adapters", () => {
    expect(providerForAdapterType("cursor_local")).toBe("cursor_local");
  });
});

describe("classifyQuotaWindowKind", () => {
  it("recognizes 5h-style windows", () => {
    expect(classifyQuotaWindowKind("5h")).toBe("quota_5h");
    expect(classifyQuotaWindowKind("Current session")).toBe("quota_5h");
  });

  it("recognizes weekly-style windows", () => {
    expect(classifyQuotaWindowKind("7d")).toBe("quota_weekly");
    expect(classifyQuotaWindowKind("Current week (all models)")).toBe("quota_weekly");
  });

  it("returns null for windows that are neither 5h nor weekly", () => {
    expect(classifyQuotaWindowKind("Credits")).toBeNull();
    expect(classifyQuotaWindowKind("Sonnet 30d")).toBeNull();
  });
});

describe("validateQuotaThresholdInput", () => {
  it("accepts integers between 1 and 100", () => {
    expect(validateQuotaThresholdInput("1")).toEqual({ amount: 1, error: null });
    expect(validateQuotaThresholdInput("80")).toEqual({ amount: 80, error: null });
    expect(validateQuotaThresholdInput("100")).toEqual({ amount: 100, error: null });
  });

  it("rejects values outside 1-100", () => {
    expect(validateQuotaThresholdInput("0").error).toBeTruthy();
    expect(validateQuotaThresholdInput("101").error).toBeTruthy();
    expect(validateQuotaThresholdInput("-5").error).toBeTruthy();
  });

  it("rejects non-integers and empty input", () => {
    expect(validateQuotaThresholdInput("80.5").error).toBeTruthy();
    expect(validateQuotaThresholdInput("abc").error).toBeTruthy();
    expect(validateQuotaThresholdInput("").error).toBeTruthy();
    expect(validateQuotaThresholdInput("   ").error).toBeTruthy();
  });
});

describe("effectiveQuotaThreshold", () => {
  it("prefers the agent's own override over the company default", () => {
    expect(effectiveQuotaThreshold(90, 60)).toBe(90);
  });

  it("falls back to the company default when the agent has no override", () => {
    expect(effectiveQuotaThreshold(null, 60)).toBe(60);
    expect(effectiveQuotaThreshold(undefined, 60)).toBe(60);
  });

  it("is null when neither the agent nor the company set a threshold", () => {
    expect(effectiveQuotaThreshold(null, null)).toBeNull();
  });
});

describe("quotaWindowReading", () => {
  const okResult: ProviderQuotaResult = {
    provider: "anthropic",
    ok: true,
    windows: [
      { label: "5h", usedPercent: 42, resetsAt: "2026-12-13T10:00:00Z", valueLabel: null },
      { label: "7d", usedPercent: 18, resetsAt: "2026-12-20T00:00:00Z", valueLabel: null },
    ],
  };
  const failedResult: ProviderQuotaResult = {
    provider: "openai",
    ok: false,
    errorFamily: "credentials_unavailable",
    windows: [],
  };

  it("returns the matching window's percent and reset for an ok account", () => {
    expect(quotaWindowReading("quota_5h", [okResult], "anthropic")).toEqual({
      percent: 42,
      resetsAt: "2026-12-13T10:00:00Z",
    });
    expect(quotaWindowReading("quota_weekly", [okResult], "anthropic")).toEqual({
      percent: 18,
      resetsAt: "2026-12-20T00:00:00Z",
    });
  });

  it("is null when the agent's provider has no account, or the account failed", () => {
    expect(quotaWindowReading("quota_5h", [okResult, failedResult], "openai")).toBeNull();
    expect(quotaWindowReading("quota_5h", [failedResult], "openai")).toBeNull();
  });

  it("is null when the agent's provider is unknown or data has not loaded yet", () => {
    expect(quotaWindowReading("quota_5h", [okResult], null)).toBeNull();
    expect(quotaWindowReading("quota_5h", undefined, "anthropic")).toBeNull();
  });
});
