import { z } from "zod";

/**
 * MON-1225 / MON-1244 — opt-in colour coding for decision *type*, layered on
 * top of the existing *status* colour system (DESIGN.md principle 5: "Status
 * is systematic" — one semantic token set, used identically everywhere; never
 * a per-source-kind palette, see AttentionQueueRow's `ATTENTION_ROW_TONE`
 * comment, MON-1205). IssueThreadInteractionCard also deliberately keeps the
 * interaction *kind* out of the reader's primary state line ("the interaction
 * kind is machinery the person being asked does not need").
 *
 * Both of those stay true for every reader by default. This module adds a
 * company-wide, opt-in accent *dot* next to the existing kind/status text —
 * never a replacement border or background — built exclusively from the same
 * AA-tuned `--status-task-*` hue tokens the rest of the product already uses
 * (DESIGN.md principle 2: tokens are the only source of visual values). No
 * new hex value is introduced anywhere in this file.
 *
 * MON-1244 elevated this from a personal, browser-local preference
 * (`localStorage`, MON-1225) to a company-wide setting under Réglages
 * généraux > Apparence: every viewer in the company now sees the same
 * mapping, set once by whoever administers general settings. A browser that
 * had already opted in locally is not migrated — the company setting is now
 * the single source of truth and simply takes over; see MON-1244 for the
 * reasoning (no reliable, privacy-safe way to read another browser's
 * localStorage server-side, and the old personal value was never anything
 * other than a local default recommendation to begin with).
 */

/** The three native decision categories the board already names informally
 * (see the Company OS socle's "Cartes pour Antoine" + block-routing rules):
 * a grill/interview question, a protected-gate confirmation, and an artifact
 * verdict. Each maps onto a concrete `IssueThreadInteraction.kind` value.
 * "Blocked chain/panne" is carried by task/attention *status*, not by an
 * interaction kind, and already renders in the systematic blocked-red
 * everywhere — it has no entry here because it needs no new setting. */
export const DECISION_CARD_TYPES = [
  "grill_question",
  "gate_confirmation",
  "artifact_validation",
] as const;
export type DecisionCardType = (typeof DECISION_CARD_TYPES)[number];

/** Every selectable hue is one of the existing systematic status tokens —
 * never a bespoke colour — so a company's mapping can never drift from the
 * app's AA/dark-mode/colour-blind-checked palette. */
export const DECISION_HUE_TOKENS = [
  "neutral",
  "blue",
  "cyan",
  "amber",
  "violet",
  "green",
  "red",
] as const;
export type DecisionHueToken = (typeof DECISION_HUE_TOKENS)[number];

/** MON-1410 round 5 — `cyan` is the one deliberate exception to "every hue is
 * an existing systematic status token": Antoine asked for the grill-question
 * colour to read as cyan/turquoise, and no `--status-task-*` value is cyan
 * (blue=in_progress, amber=todo, violet=in_review, green=done, red=blocked).
 * Rather than mint a brand-new hex, it points at `--decision-hue-cyan` in
 * `ui/src/index.css`, itself pinned to the same cyan-600 Tailwind token
 * already used in the product (`--color-cyan-600`, matches OrgChart's
 * `--hex-22d3ee` family) — so this still only ever indirects through a
 * named design-system colour, never a one-off literal in this file. */
const HUE_CSS_VAR: Record<DecisionHueToken, string> = {
  neutral: "--status-task-backlog",
  blue: "--status-task-in_progress",
  cyan: "--decision-hue-cyan",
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

const HUE_TINT_VAR: Record<DecisionHueToken, { bg: string; border: string }> = {
  neutral: { bg: "--decision-card-tint-neutral-bg", border: "--decision-card-tint-neutral-border" },
  blue: { bg: "--decision-card-tint-blue-bg", border: "--decision-card-tint-blue-border" },
  cyan: { bg: "--decision-card-tint-cyan-bg", border: "--decision-card-tint-cyan-border" },
  amber: { bg: "--decision-card-tint-amber-bg", border: "--decision-card-tint-amber-border" },
  violet: { bg: "--decision-card-tint-violet-bg", border: "--decision-card-tint-violet-border" },
  green: { bg: "--decision-card-tint-green-bg", border: "--decision-card-tint-green-border" },
  red: { bg: "--decision-card-tint-red-bg", border: "--decision-card-tint-red-border" },
};

/**
 * MON-1410 (Sakura, round 3→4) — the whole shell (background + the full
 * perimeter border, all four sides the same colour) tinted by the decision's
 * typology hue, for an *open* decision card. Round 2's "neutral surface + a
 * coloured left edge only" read, on review, as "a badge, not a coloured
 * card" — explicitly rejected ("je veux que ça soit les cartes complètes qui
 * prennent cette couleur-là [...] pas juste des badges"). Round 3 restored
 * the whole-card tint from round 1, tuned to the product's existing
 * notice/callout treatment (`--tc-status-notice-warning-*` in
 * `ui/src/index.css`). Round 4 picked this "full-colour card" direction (its
 * "D" option in the round 4 A/B/C/D mockup vote) then asked for the
 * background to read a little closer to the border's hue — background moved
 * from 8% to 14% over the source hue, border unchanged at 40%. One colour,
 * one job: the uniform border is still the sole typology marker — no
 * separate stronger left-edge override. Derived tokens only
 * (`ui/src/index.css`, `--decision-card-tint-*`), themselves `color-mix()`
 * over the same `--status-task-*` source as {@link decisionHueColorVar} — no
 * new hex.
 */
export function decisionHueTintVars(hue: DecisionHueToken): {
  backgroundColor: string;
  borderColor: string;
} {
  const vars = HUE_TINT_VAR[hue];
  return { backgroundColor: `var(${vars.bg})`, borderColor: `var(${vars.border})` };
}

/**
 * Recommended palette (Sakura, MON-1225, cyan swap MON-1410 round 5): each
 * native type borrows the systematic hue whose existing meaning already
 * matches it, so recognising the dot costs the operator nothing new —
 *  - grill_question      → cyan   (Antoine's explicit MON-1410 round 5 pick,
 *    replacing blue/"in progress" — the one deliberate non-status hue, see
 *    {@link HUE_CSS_VAR})
 *  - gate_confirmation    → amber  (same hue as "todo" / caution before an
 *    irreversible action)
 *  - artifact_validation  → violet (same hue as "in review")
 *  - (blocked chain/panne is already --status-task-blocked red, unconfigurable
 *    here — reusing it would be redundant, not a new assignment)
 */
export const RECOMMENDED_DECISION_TYPE_COLORS: Record<DecisionCardType, DecisionHueToken> = {
  grill_question: "cyan",
  gate_confirmation: "amber",
  artifact_validation: "violet",
};

export interface DecisionTypeColorPrefs {
  enabled: boolean;
  colors: Record<DecisionCardType, DecisionHueToken>;
}

export function defaultDecisionTypeColorPrefs(): DecisionTypeColorPrefs {
  // MON-1336: the accent reads as a left border + tinted badge now (not a
  // 2px dot), visible enough to be a sane default — companies still turn it
  // off in Réglages généraux > Apparence if they prefer the neutral look.
  return { enabled: true, colors: { ...RECOMMENDED_DECISION_TYPE_COLORS } };
}

/** Validates a company's stored preference, falling back to the recommended
 * colour for any type missing or carrying an invalid hue. Never throws —
 * used both to parse PATCH bodies and to sanitize a row read back from
 * storage. */
export const decisionTypeColorPrefsSchema = z
  .object({
    // MON-1336: keep in lock-step with defaultDecisionTypeColorPrefs() above.
    enabled: z.boolean().optional().default(true),
    colors: z
      .object({
        grill_question: z.enum(DECISION_HUE_TOKENS).optional(),
        gate_confirmation: z.enum(DECISION_HUE_TOKENS).optional(),
        artifact_validation: z.enum(DECISION_HUE_TOKENS).optional(),
      })
      .strict()
      .optional()
      .default({}),
  })
  .strict()
  .transform((value): DecisionTypeColorPrefs => ({
    enabled: value.enabled,
    colors: {
      grill_question: value.colors.grill_question ?? RECOMMENDED_DECISION_TYPE_COLORS.grill_question,
      gate_confirmation: value.colors.gate_confirmation ?? RECOMMENDED_DECISION_TYPE_COLORS.gate_confirmation,
      artifact_validation: value.colors.artifact_validation ?? RECOMMENDED_DECISION_TYPE_COLORS.artifact_validation,
    },
  }));

/** Maps an interaction kind to its decision-type bucket, or null for kinds
 * this feature does not colour (suggestions, routines, etc. stay status-only). */
export function decisionCardTypeForKind(kind: string): DecisionCardType | null {
  switch (kind) {
    case "ask_user_questions":
      return "grill_question";
    case "request_confirmation":
      return "gate_confirmation";
    case "request_item_verdicts":
    case "request_checkbox_confirmation":
      return "artifact_validation";
    default:
      return null;
  }
}
