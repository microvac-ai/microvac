import type { BudgetWindowKind, ProviderQuotaResult } from "@paperclipai/shared";

/** The two quota windows a quota_percent budget policy can target (ADR 0031). */
export const QUOTA_BUDGET_WINDOW_KINDS = ["quota_5h", "quota_weekly"] as const;

export type QuotaBudgetWindowKind = (typeof QUOTA_BUDGET_WINDOW_KINDS)[number];

/**
 * Maps an agent adapter type to the provider quota-windows slug, mirroring
 * server/src/services/quota-windows.ts#providerSlugForAdapterType. Kept in
 * sync manually: this is UI-only display logic, not the admission gate.
 */
export function providerForAdapterType(adapterType: string): string {
  switch (adapterType) {
    case "claude_local":
      return "anthropic";
    case "codex_local":
      return "openai";
    default:
      return adapterType;
  }
}

/**
 * Classifies a provider quota window's free-form label into the budget
 * window kind it corresponds to, or null when it does not map to either
 * quota budget window. Provider labels are short strings such as "5h",
 * "7d", "Current session" or "Current week (all models)".
 */
export function classifyQuotaWindowKind(label: string): QuotaBudgetWindowKind | null {
  const normalized = label.toLowerCase();
  if (normalized.includes("5h") || normalized.includes("session")) return "quota_5h";
  if (normalized.includes("7d") || normalized.includes("week")) return "quota_weekly";
  return null;
}

export interface QuotaWindowReading {
  percent: number | null;
  resetsAt: string | null;
}

/**
 * Finds the reading for one quota budget window across every account result
 * reported for a provider. Returns null when no account for this provider
 * reported a window of this kind (fail-closed: the UI must treat this as
 * "quota unavailable", per ADR 0031).
 */
export function quotaWindowReading(
  windowKind: QuotaBudgetWindowKind,
  providerResults: ProviderQuotaResult[] | undefined,
  provider: string | null,
): QuotaWindowReading | null {
  if (!provider || !providerResults) return null;
  for (const result of providerResults) {
    if (result.provider !== provider || !result.ok) continue;
    for (const window of result.windows) {
      if (classifyQuotaWindowKind(window.label) === windowKind) {
        return { percent: window.usedPercent, resetsAt: window.resetsAt };
      }
    }
  }
  return null;
}

/** The threshold that actually applies to an agent for one window: its own
 * override when set, otherwise the company default. */
export function effectiveQuotaThreshold(
  agentAmount: number | null | undefined,
  companyAmount: number | null | undefined,
): number | null {
  if (typeof agentAmount === "number") return agentAmount;
  if (typeof companyAmount === "number") return companyAmount;
  return null;
}

export type QuotaThresholdValidation = { amount: number; error: null } | { amount: null; error: string };

/** Validates raw text input for a quota_percent threshold: must be an
 * integer between 1 and 100 (packages/shared/src/validators/budget.ts). */
export function validateQuotaThresholdInput(raw: string): QuotaThresholdValidation {
  const trimmed = raw.trim();
  if (trimmed === "") return { amount: null, error: "Enter a threshold between 1 and 100." };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed)) return { amount: null, error: "The threshold must be a whole number." };
  if (parsed < 1 || parsed > 100) return { amount: null, error: "The threshold must be between 1 and 100." };
  return { amount: parsed, error: null };
}

export function quotaBudgetWindowLabel(windowKind: QuotaBudgetWindowKind | BudgetWindowKind): string {
  return windowKind === "quota_5h" ? "5h window" : "Weekly window";
}
