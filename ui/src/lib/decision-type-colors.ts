import type { IssueThreadInteraction } from "./issue-thread-interactions";
import {
  DECISION_CARD_TYPES,
  DECISION_HUE_TOKENS,
  RECOMMENDED_DECISION_TYPE_COLORS,
  decisionCardTypeForKind as decisionCardTypeForKindShared,
  decisionHueColorVar,
  decisionCardSurfaceVars,
  defaultDecisionTypeColorPrefs,
  type DecisionCardType,
  type DecisionHueToken,
  type DecisionTypeColorPrefs,
} from "@paperclipai/shared";

/**
 * MON-1225 / MON-1244 — re-exports the company-wide decision-type colour
 * constants from @paperclipai/shared (single source of truth, shared with the
 * server's validation) and adds the one UI-only helper that needs the local
 * `IssueThreadInteraction` type: mapping an interaction's `kind` to its
 * decision-type bucket.
 *
 * This preference moved from a per-browser `localStorage` opt-in (MON-1225)
 * to a company-wide setting under Réglages généraux > Apparence (MON-1244);
 * see `useDecisionTypeColorPrefs` and `DecisionTypeColorSettings`.
 */
export {
  DECISION_CARD_TYPES,
  DECISION_HUE_TOKENS,
  RECOMMENDED_DECISION_TYPE_COLORS,
  decisionHueColorVar,
  decisionCardSurfaceVars,
  defaultDecisionTypeColorPrefs,
  type DecisionCardType,
  type DecisionHueToken,
  type DecisionTypeColorPrefs,
};

/** Maps an interaction kind to its decision-type bucket, or null for kinds
 * this feature does not colour (suggestions, routines, etc. stay status-only). */
export function decisionCardTypeForKind(kind: IssueThreadInteraction["kind"]): DecisionCardType | null {
  return decisionCardTypeForKindShared(kind);
}
