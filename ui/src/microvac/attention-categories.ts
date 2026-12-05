import type { AttentionItem, AttentionSourceKind } from "@paperclipai/shared";
import { t } from "@/i18n";

/**
 * Needs You categories: what kind of answer an attention card waits for.
 * The order is the display order of the "Category" grouping.
 */
export const ATTENTION_CATEGORIES = ["question", "subtask", "agent_failed", "review", "other"] as const;
export type AttentionCategory = (typeof ATTENTION_CATEGORIES)[number];

/** Labels in the UI language: each read goes through i18next. */
export const ATTENTION_CATEGORY_LABELS: Readonly<Record<AttentionCategory, string>> = {
  get question() { return t("microvac.attention.question"); },
  get subtask() { return t("microvac.attention.subtask"); },
  get agent_failed() { return t("microvac.attention.agentFailed"); },
  get review() { return t("microvac.attention.review"); },
  get other() { return t("microvac.attention.other"); },
};

const CATEGORY_BY_SOURCE: Partial<Record<AttentionSourceKind, AttentionCategory>> = {
  issue_thread_interaction: "question",
  blocker_attention: "subtask",
  failed_run: "agent_failed",
  recovery_action: "agent_failed",
  agent_error_alert: "agent_failed",
  review: "review",
  approval: "review",
  decision: "review",
  join_request: "review",
};

export function attentionCategory(item: Pick<AttentionItem, "sourceKind">): AttentionCategory {
  return CATEGORY_BY_SOURCE[item.sourceKind] ?? "other";
}

export function isAttentionCategory(value: unknown): value is AttentionCategory {
  return typeof value === "string" && (ATTENTION_CATEGORIES as readonly string[]).includes(value);
}

/** Categories present in `items`, in display order. */
export function presentAttentionCategories(items: Pick<AttentionItem, "sourceKind">[]): AttentionCategory[] {
  const present = new Set(items.map(attentionCategory));
  return ATTENTION_CATEGORIES.filter((category) => present.has(category));
}

/** Groups `items` by category, in display order, skipping empty categories. */
export function groupByAttentionCategory<T extends Pick<AttentionItem, "sourceKind">>(
  items: T[],
): { key: string; label: string; items: T[] }[] {
  const buckets = new Map<AttentionCategory, T[]>();
  for (const item of items) {
    const category = attentionCategory(item);
    buckets.set(category, [...(buckets.get(category) ?? []), item]);
  }
  return ATTENTION_CATEGORIES.filter((category) => buckets.has(category)).map((category) => ({
    key: `category:${category}`,
    label: ATTENTION_CATEGORY_LABELS[category],
    items: buckets.get(category)!,
  }));
}
