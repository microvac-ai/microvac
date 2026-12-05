import type { IssueThreadInteraction } from "./issue-thread-interactions";

/**
 * MON-1225 — opt-in colour coding for decision *type*, layered on top of the
 * existing *status* colour system (DESIGN.md principle 5: "Status is
 * systematic" — one semantic token set, used identically everywhere; never a
 * per-source-kind palette, see AttentionQueueRow's `ATTENTION_ROW_TONE`
 * comment, MON-1205). IssueThreadInteractionCard also deliberately keeps the
 * interaction *kind* out of the reader's primary state line ("the interaction
 * kind is machinery the person being asked does not need").
 *
 * Both of those stay true for every reader by default. This module adds a
 * personal, opt-in accent *dot* next to the existing kind/status text — never
 * a replacement border or background — built exclusively from the same
 * AA-tuned `--status-task-*` hue tokens the rest of the product already uses
 * (DESIGN.md principle 2: tokens are the only source of visual values). No
 * new hex value is introduced anywhere in this file.
 */

/** The four native decision categories the board already names informally
 * (see the Company OS socle's "Cartes pour Antoine" + block-routing rules):
 * a grill/interview question, a protected-gate confirmation, a blocked
 * chain/panne, and an artifact verdict. The first three map onto concrete
 * `IssueThreadInteraction.kind` values; "blocked chain/panne" is carried by
 * task/attention *status*, not by an interaction kind, and already renders in
 * the systematic blocked-red everywhere — it has no entry here because it
 * needs no new setting. */
export const DECISION_CARD_TYPES = [
  "grill_question",
  "gate_confirmation",
  "artifact_validation",
] as const;
export type DecisionCardType = (typeof DECISION_CARD_TYPES)[number];

/** Every selectable hue is one of the existing systematic status tokens —
 * never a bespoke colour — so a personalised mapping can never drift from the
 * app's AA/dark-mode/colour-blind-checked palette. */
export const DECISION_HUE_TOKENS = [
  "neutral",
  "blue",
  "amber",
  "violet",
  "green",
  "red",
] as const;
export type DecisionHueToken = (typeof DECISION_HUE_TOKENS)[number];

const HUE_CSS_VAR: Record<DecisionHueToken, string> = {
  neutral: "--status-task-backlog",
  blue: "--status-task-in_progress",
  amber: "--status-task-todo",
  violet: "--status-task-in_review",
  green: "--status-task-done",
  red: "--status-task-blocked",
};

/** CSS custom-property reference for a hue token — use for `backgroundColor`
 * on the accent dot, never a literal hex. */
export function decisionHueColorVar(hue: DecisionHueToken): string {
  return `var(${HUE_CSS_VAR[hue]})`;
}

/**
 * Recommended palette (Sakura, MON-1225): each native type borrows the
 * systematic hue whose existing meaning already matches it, so recognising
 * the dot costs the operator nothing new —
 *  - grill_question      → blue   (same hue as "in progress" / awaiting input)
 *  - gate_confirmation    → amber  (same hue as "todo" / caution before an
 *    irreversible action)
 *  - artifact_validation  → violet (same hue as "in review")
 *  - (blocked chain/panne is already --status-task-blocked red, unconfigurable
 *    here — reusing it would be redundant, not a new assignment)
 */
export const RECOMMENDED_DECISION_TYPE_COLORS: Record<DecisionCardType, DecisionHueToken> = {
  grill_question: "blue",
  gate_confirmation: "amber",
  artifact_validation: "violet",
};

export interface DecisionTypeColorPrefs {
  enabled: boolean;
  colors: Record<DecisionCardType, DecisionHueToken>;
}

const STORAGE_KEY = "paperclip.decisionTypeColors";

function defaultPrefs(): DecisionTypeColorPrefs {
  return { enabled: false, colors: { ...RECOMMENDED_DECISION_TYPE_COLORS } };
}

/** Reads the viewer's personal preference. Never throws — storage access can
 * fail in restricted/embedded contexts, and a missing preference is just the
 * (disabled) default. */
export function readDecisionTypeColorPrefs(): DecisionTypeColorPrefs {
  if (typeof window === "undefined") return defaultPrefs();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultPrefs();
    const parsed = JSON.parse(raw) as Partial<DecisionTypeColorPrefs>;
    const colors = { ...RECOMMENDED_DECISION_TYPE_COLORS };
    for (const type of DECISION_CARD_TYPES) {
      const value = parsed.colors?.[type];
      if (value && (DECISION_HUE_TOKENS as readonly string[]).includes(value)) {
        colors[type] = value;
      }
    }
    return { enabled: parsed.enabled === true, colors };
  } catch {
    return defaultPrefs();
  }
}

export function writeDecisionTypeColorPrefs(prefs: DecisionTypeColorPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(STORAGE_EVENT));
  } catch {
    // Ignore local storage write failures in restricted environments.
  }
}

/** Dispatched (same-tab) whenever this module writes prefs, so every reader
 * (settings page, card) re-renders without a page reload. */
export const STORAGE_EVENT = "paperclip:decision-type-colors-changed";

/** Maps an interaction kind to its decision-type bucket, or null for kinds
 * this feature does not colour (suggestions, routines, etc. stay status-only). */
export function decisionCardTypeForKind(kind: IssueThreadInteraction["kind"]): DecisionCardType | null {
  switch (kind) {
    case "ask_user_questions":
      return "grill_question";
    case "request_confirmation":
      return "gate_confirmation";
    case "request_item_verdicts":
      return "artifact_validation";
    default:
      return null;
  }
}
