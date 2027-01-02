import { decisions } from "@microvac/ui";
import { t } from "./i18n.js";
import type { AttentionItem, AttentionProjectRef, AttentionSourceKind } from "./types.js";

/**
 * The native Decisions page's list (`docs/microvac/decisions.md`), as pure
 * functions: which attention cards are decisions, who they are for, how they
 * group and sort, and the snooze times. No React, no network.
 */

/**
 * Decisions (see `GLOSSARY.md`): the cards an agent asks a person to answer,
 * plus the native approvals (hire and other approvals, budget, join request).
 * Blocked chains, failed runs, recovery actions and reviews are not decisions.
 */
export const DECISION_SOURCE_KINDS: readonly AttentionSourceKind[] = Object.freeze([
  "issue_thread_interaction",
  "decision",
  "approval",
  "budget_alert",
  "join_request",
]);

/** Attention feed views the page merges: addressed to the viewer, unassigned, addressed to the company. */
export const DECISION_FEED_VIEWS = ["mine", "unassigned", "company"] as const;
export type DecisionFeedView = (typeof DECISION_FEED_VIEWS)[number];
export type DecisionFeeds = Partial<Record<DecisionFeedView, readonly AttentionItem[] | undefined>>;

/** "for you": addressed to the viewer; "anyone": unassigned or addressed to the company. */
export type DecisionMarker = "for-you" | "anyone";

export interface NativeDecision {
  /** `<sourceKind>:<subject id>`, the key of `?card=` and of decision triage. */
  key: string;
  item: AttentionItem;
  marker: DecisionMarker;
  /** End of the snooze when the card is snoozed now, else `null`. */
  snoozedUntil: string | null;
  /** Where the snooze is stored: decision triage, or an Inbox dismissal set elsewhere. */
  snoozeSource: "triage" | "inbox" | null;
}

export interface DecisionList {
  open: NativeDecision[];
  snoozed: NativeDecision[];
}

export function decisionKey(item: Pick<AttentionItem, "sourceKind" | "subject" | "companyId">): string {
  return `${item.companyId ? `${item.companyId}:` : ""}${item.sourceKind}:${item.subject.id}`;
}

/** Parses `?card=<kind>:<id>`; `null` when absent or malformed. */
export function parseCardParam(value: string | null | undefined): string | null {
  if (!value) return null;
  const at = value.indexOf(":");
  return at > 0 && at < value.length - 1 ? value : null;
}

function time(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isDecisionItem(item: AttentionItem): boolean {
  return DECISION_SOURCE_KINDS.includes(item.sourceKind);
}

/** An automatic provider-limit retry waits on its own; the person has nothing to answer. */
function isAutomatic(item: AttentionItem): boolean {
  return Boolean(item.providerLimit && item.providerLimit.state !== "needs_retry");
}

function toDecision(item: AttentionItem, marker: DecisionMarker, now: number): NativeDecision | null {
  if (!isDecisionItem(item) || item.archivedAt || isAutomatic(item)) return null;
  let snoozedUntil: string | null = null;
  let snoozeSource: NativeDecision["snoozeSource"] = null;
  if (item.snoozedUntil && time(item.snoozedUntil) > now) {
    snoozedUntil = item.snoozedUntil;
    snoozeSource = "triage";
  }
  const dismissal = item.dismissal;
  if (dismissal?.isActive) {
    // Archived for this person (Inbox or Close… menu): not a decision to show.
    if (dismissal.kind !== "snooze") return null;
    if (!snoozedUntil && dismissal.snoozedUntil && time(dismissal.snoozedUntil) > now) {
      snoozedUntil = dismissal.snoozedUntil;
      snoozeSource = "inbox";
    }
  }
  return { key: decisionKey(item), item, marker, snoozedUntil, snoozeSource };
}

/**
 * One list from the three audience views (fetched with `includeDismissed`, so
 * snoozed cards come too). A card in several views shows once, marked "for
 * you" when it is addressed to the viewer. Obligation evidence folds into its
 * lead (`fold`, Microvac UI's `decisions.foldObligations`), as on the upstream page.
 */
export function collectDecisions(
  feeds: DecisionFeeds,
  now: number,
  fold: (items: readonly AttentionItem[]) => { cards: AttentionItem[] } = (items) => ({ cards: [...items] }),
): DecisionList {
  const byKey = new Map<string, NativeDecision>();
  for (const view of DECISION_FEED_VIEWS) {
    const items = feeds[view];
    if (!items) continue;
    const marker: DecisionMarker = view === "mine" ? "for-you" : "anyone";
    for (const item of fold(items).cards) {
      const decision = toDecision(item, marker, now);
      if (!decision || byKey.has(decision.key)) continue;
      byKey.set(decision.key, decision);
    }
  }
  const open: NativeDecision[] = [];
  const snoozed: NativeDecision[] = [];
  for (const decision of byKey.values()) (decision.snoozedUntil ? snoozed : open).push(decision);
  snoozed.sort((a, b) => time(a.snoozedUntil) - time(b.snoozedUntil) || a.key.localeCompare(b.key));
  return { open, snoozed };
}

// --- Labels ---------------------------------------------------------------

/** Message keys of the interaction kinds, under `type.`. */
const INTERACTION_TYPE_KEYS: Record<string, string> = {
  ask_user_questions: "question",
  request_confirmation: "confirmation",
  request_checkbox_confirmation: "confirmation",
  request_item_verdicts: "verdicts",
  suggest_tasks: "suggestedTasks",
  connection_intent: "connection",
  plugin_card: "card",
};

const APPROVAL_TYPE_KEYS: Record<string, string> = {
  hire_agent: "hire",
  budget_override_required: "budget",
};

/** The card's type, shown on the card and used by the "Type" grouping. */
export function decisionTypeLabel(item: AttentionItem): string {
  switch (item.sourceKind) {
    case "issue_thread_interaction": {
      if (item.detail?.kind === "plan_approval") return t("type.planReview");
      const kind = item.subject.metadata?.kind;
      return t(`type.${(typeof kind === "string" && INTERACTION_TYPE_KEYS[kind]) || "question"}`);
    }
    case "decision":
      return t("type.choice");
    case "approval": {
      const type = item.detail?.kind === "approval" ? item.detail.approvalType : item.subject.metadata?.type;
      return t(`type.${(typeof type === "string" && APPROVAL_TYPE_KEYS[type]) || "approval"}`);
    }
    case "budget_alert":
      return t("type.budget");
    case "join_request":
      return t("type.joinRequest");
    default:
      return t("type.decision");
  }
}

/** The agent that asked, for the card and the "Agent" grouping. */
export function decisionAgentName(item: AttentionItem): string | null {
  const name = item.originAgentName ?? item.requester?.name ?? null;
  return name && name.trim() ? name.trim() : null;
}

// --- Grouping and sort ------------------------------------------------------

export const DECISION_CATEGORIES = ["question", "review", "other"] as const;
export type DecisionCategory = (typeof DECISION_CATEGORIES)[number];

export function decisionCategory(item: AttentionItem): DecisionCategory {
  if (item.sourceKind === "issue_thread_interaction") return "question";
  if (["decision", "approval", "join_request"].includes(item.sourceKind)) return "review";
  return "other";
}

export function categoryLabel(category: DecisionCategory): string {
  return t(`category.${category}`);
}

export const DECISION_EFFORTS = ["quick", "medium", "deep", "unknown"] as const;
export type DecisionEffort = (typeof DECISION_EFFORTS)[number];
export const decisionEffort = (item: AttentionItem): DecisionEffort => decisions.responseEffort(item);
export const effortLabel = (effort: DecisionEffort): string => t(`effort.${effort}`);

export const DECISION_GROUPINGS = ["subject", "project", "type", "agent", "category", "effort", "none"] as const;
export type DecisionGrouping = (typeof DECISION_GROUPINGS)[number];
export const DEFAULT_GROUPING: DecisionGrouping = "subject";

export const DECISION_SORTS = ["oldest", "newest"] as const;
export type DecisionSort = (typeof DECISION_SORTS)[number];
export const DEFAULT_SORT: DecisionSort = "oldest";

/** The grouping's label in the UI language. */
export function groupingLabel(grouping: DecisionGrouping): string {
  return t(`grouping.${grouping}`);
}

export interface DecisionGroup {
  key: string;
  label: string;
  /** Set for project groups: the project's colour and icon. */
  project: AttentionProjectRef | null;
  decisions: NativeDecision[];
}

const NO_GROUP_KEY = "__none__";

/** The subject of each task, by task id (ADR 0048). */
export type DecisionSubjects = Record<string, { id: string; title: string }>;

/** The task a decision is about. */
export function decisionTaskId(item: AttentionItem): string | null {
  const taskId = item.subject.metadata?.issueId;
  return typeof taskId === "string" ? taskId : (item.relatedIssue?.id ?? null);
}

/** Subjects come from a plugin: without it, the page offers no such grouping and falls back to projects. */
export function availableGroupings(subjects: DecisionSubjects | null): readonly DecisionGrouping[] {
  return subjects ? DECISION_GROUPINGS : DECISION_GROUPINGS.filter((grouping) => grouping !== "subject");
}

/** When the card started waiting: its creation, else its last activity. */
export function decisionAskedAt(decision: NativeDecision): string {
  return decision.item.createdAt || decision.item.activityAt;
}

export function sortDecisions(decisions: readonly NativeDecision[], order: DecisionSort): NativeDecision[] {
  const direction = order === "oldest" ? 1 : -1;
  return [...decisions].sort(
    (a, b) => direction * (time(decisionAskedAt(a)) - time(decisionAskedAt(b))) || a.key.localeCompare(b.key),
  );
}

function groupOf(decision: NativeDecision, grouping: DecisionGrouping, subjects: DecisionSubjects): Omit<DecisionGroup, "decisions"> {
  const { item } = decision;
  switch (grouping) {
    case "subject": {
      const subject = subjects[decisionTaskId(item) ?? ""];
      return subject ? { key: subject.id, label: subject.title, project: null } : { key: NO_GROUP_KEY, label: t("grouping.noSubject"), project: null };
    }
    case "project":
      return item.project
        ? { key: item.project.id, label: item.project.name, project: item.project }
        : { key: NO_GROUP_KEY, label: t("grouping.noProject"), project: null };
    case "type": {
      const label = decisionTypeLabel(item);
      return { key: label, label, project: null };
    }
    case "category": {
      const category = decisionCategory(item);
      return { key: category, label: categoryLabel(category), project: null };
    }
    case "effort": {
      const effort = decisionEffort(item);
      return { key: effort, label: effortLabel(effort), project: null };
    }
    case "agent": {
      const name = decisionAgentName(item);
      return name ? { key: name, label: name, project: null } : { key: NO_GROUP_KEY, label: t("grouping.noAgent"), project: null };
    }
    default:
      return { key: NO_GROUP_KEY, label: "", project: null };
  }
}

/**
 * Groups sorted cards. Groups follow their first card in the chosen order;
 * cards without a project (or agent) go last. "None" gives one unnamed group.
 */
export function groupDecisions(
  decisions: readonly NativeDecision[],
  grouping: DecisionGrouping,
  order: DecisionSort,
  subjects: DecisionSubjects = {},
): DecisionGroup[] {
  const groups = new Map<string, DecisionGroup>();
  for (const decision of sortDecisions(decisions, order)) {
    const head = groupOf(decision, grouping, subjects);
    let group = groups.get(head.key);
    if (!group) {
      group = { ...head, decisions: [] };
      groups.set(head.key, group);
    }
    group.decisions.push(decision);
  }
  const list = [...groups.values()];
  if (grouping === "none") return list;
  if (grouping === "effort") return list.sort((a, b) => DECISION_EFFORTS.indexOf(a.key as DecisionEffort) - DECISION_EFFORTS.indexOf(b.key as DecisionEffort));
  if (grouping === "category") return list.sort((a, b) => DECISION_CATEGORIES.indexOf(a.key as DecisionCategory) - DECISION_CATEGORIES.indexOf(b.key as DecisionCategory));
  const rest = list.filter((group) => group.key !== NO_GROUP_KEY);
  const missing = list.find((group) => group.key === NO_GROUP_KEY);
  return missing ? [...rest, missing] : rest;
}

/** The cards in the order the page shows them, for J/K and "open the next one". */
export function displayOrder(groups: readonly DecisionGroup[]): NativeDecision[] {
  return groups.flatMap((group) => group.decisions);
}

/**
 * The card to open after `answeredKey` left the list: the one that followed
 * it, else the one before it, else none.
 */
export function nextOpenKey(previousOrder: readonly string[], answeredKey: string, remaining: readonly string[]): string | null {
  const left = new Set(remaining);
  const at = previousOrder.indexOf(answeredKey);
  if (at >= 0) {
    for (let index = at + 1; index < previousOrder.length; index++) if (left.has(previousOrder[index]!)) return previousOrder[index]!;
    for (let index = at - 1; index >= 0; index--) if (left.has(previousOrder[index]!)) return previousOrder[index]!;
  }
  return remaining[0] ?? null;
}

// --- Snooze -------------------------------------------------------------------

export interface SnoozePreset {
  key: "3h" | "tomorrow" | "monday" | "week";
  label: string;
  until: Date;
}

const HOUR_MS = 3_600_000;

/** The snooze choices, in the browser's local time. */
export function snoozePresets(now: Date): SnoozePreset[] {
  const inThreeHours = new Date(now.getTime() + 3 * HOUR_MS);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const monday = new Date(now);
  // Next Monday, a week ahead when today is Monday.
  const daysToMonday = (8 - monday.getDay()) % 7 || 7;
  monday.setDate(monday.getDate() + daysToMonday);
  monday.setHours(9, 0, 0, 0);
  const week = new Date(now.getTime() + 7 * 24 * HOUR_MS);
  return [
    { key: "3h", label: t("snooze.3h"), until: inThreeHours },
    { key: "tomorrow", label: t("snooze.tomorrow"), until: tomorrow },
    { key: "monday", label: t("snooze.monday"), until: monday },
    { key: "week", label: t("snooze.week"), until: week },
  ];
}
