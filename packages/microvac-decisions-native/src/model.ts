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

export function decisionKey(item: Pick<AttentionItem, "sourceKind" | "subject">): string {
  return `${item.sourceKind}:${item.subject.id}`;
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

const INTERACTION_TYPE_LABELS: Record<string, string> = {
  ask_user_questions: "Question",
  request_confirmation: "Confirmation",
  request_checkbox_confirmation: "Confirmation",
  request_item_verdicts: "Verdicts",
  suggest_tasks: "Suggested tasks",
  connection_intent: "Connection",
  plugin_card: "Card",
};

const APPROVAL_TYPE_LABELS: Record<string, string> = {
  hire_agent: "Hire",
  budget_override_required: "Budget",
};

/** The card's type, shown on the card and used by the "Type" grouping. */
export function decisionTypeLabel(item: AttentionItem): string {
  switch (item.sourceKind) {
    case "issue_thread_interaction": {
      if (item.detail?.kind === "plan_approval") return "Plan review";
      const kind = item.subject.metadata?.kind;
      return (typeof kind === "string" && INTERACTION_TYPE_LABELS[kind]) || "Question";
    }
    case "decision":
      return "Choice";
    case "approval": {
      const type = item.detail?.kind === "approval" ? item.detail.approvalType : item.subject.metadata?.type;
      return (typeof type === "string" && APPROVAL_TYPE_LABELS[type]) || "Approval";
    }
    case "budget_alert":
      return "Budget";
    case "join_request":
      return "Join request";
    default:
      return "Decision";
  }
}

/** The agent that asked, for the card and the "Agent" grouping. */
export function decisionAgentName(item: AttentionItem): string | null {
  const name = item.originAgentName ?? item.requester?.name ?? null;
  return name && name.trim() ? name.trim() : null;
}

// --- Grouping and sort ------------------------------------------------------

export const DECISION_GROUPINGS = ["project", "type", "agent", "none"] as const;
export type DecisionGrouping = (typeof DECISION_GROUPINGS)[number];
export const DEFAULT_GROUPING: DecisionGrouping = "project";

export const DECISION_SORTS = ["oldest", "newest"] as const;
export type DecisionSort = (typeof DECISION_SORTS)[number];
export const DEFAULT_SORT: DecisionSort = "oldest";

export const GROUPING_LABELS: Record<DecisionGrouping, string> = {
  project: "Project",
  type: "Type",
  agent: "Agent",
  none: "None",
};

export interface DecisionGroup {
  key: string;
  label: string;
  /** Set for project groups: the project's colour and icon. */
  project: AttentionProjectRef | null;
  decisions: NativeDecision[];
}

const NO_GROUP_KEY = "__none__";
const NO_PROJECT_LABEL = "No project";
const NO_AGENT_LABEL = "No agent";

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

function groupOf(decision: NativeDecision, grouping: DecisionGrouping): Omit<DecisionGroup, "decisions"> {
  const { item } = decision;
  switch (grouping) {
    case "project":
      return item.project
        ? { key: item.project.id, label: item.project.name, project: item.project }
        : { key: NO_GROUP_KEY, label: NO_PROJECT_LABEL, project: null };
    case "type": {
      const label = decisionTypeLabel(item);
      return { key: label, label, project: null };
    }
    case "agent": {
      const name = decisionAgentName(item);
      return name ? { key: name, label: name, project: null } : { key: NO_GROUP_KEY, label: NO_AGENT_LABEL, project: null };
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
): DecisionGroup[] {
  const groups = new Map<string, DecisionGroup>();
  for (const decision of sortDecisions(decisions, order)) {
    const head = groupOf(decision, grouping);
    let group = groups.get(head.key);
    if (!group) {
      group = { ...head, decisions: [] };
      groups.set(head.key, group);
    }
    group.decisions.push(decision);
  }
  const list = [...groups.values()];
  if (grouping === "none") return list;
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
    { key: "3h", label: "3 hours", until: inThreeHours },
    { key: "tomorrow", label: "Tomorrow 9:00", until: tomorrow },
    { key: "monday", label: "Monday 9:00", until: monday },
    { key: "week", label: "One week", until: week },
  ];
}
