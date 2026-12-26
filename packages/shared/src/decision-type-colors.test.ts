import { describe, expect, it } from "vitest";
import {
  DECISION_CARD_TYPES,
  DECISION_HUE_TOKENS,
  RECOMMENDED_DECISION_TYPE_COLORS,
  decisionCardTypeForKind,
  decisionHueColorVar,
  decisionTypeColorPrefsSchema,
  defaultDecisionTypeColorPrefs,
} from "./decision-type-colors.js";

describe("decision-type-colors", () => {
  it("defaults to enabled with the recommended palette (MON-1336)", () => {
    const prefs = defaultDecisionTypeColorPrefs();
    expect(prefs.enabled).toBe(true);
    expect(prefs.colors).toEqual(RECOMMENDED_DECISION_TYPE_COLORS);
  });

  it("maps every native decision type to a hue", () => {
    for (const type of DECISION_CARD_TYPES) {
      expect(DECISION_HUE_TOKENS).toContain(RECOMMENDED_DECISION_TYPE_COLORS[type]);
    }
  });

  it("maps known interaction kinds to their decision-type bucket", () => {
    expect(decisionCardTypeForKind("ask_user_questions")).toBe("grill_question");
    expect(decisionCardTypeForKind("request_confirmation")).toBe("gate_confirmation");
    expect(decisionCardTypeForKind("request_item_verdicts")).toBe("artifact_validation");
    // Ticking the items to publish validates them too: same colour as verdicts.
    expect(decisionCardTypeForKind("request_checkbox_confirmation")).toBe("artifact_validation");
  });

  it("returns null for kinds this feature does not colour", () => {
    expect(decisionCardTypeForKind("suggest_tasks")).toBeNull();
    expect(decisionCardTypeForKind("connection_intent")).toBeNull();
  });

  it("never introduces a hex colour — only CSS variable references (cyan is the one deliberate non-status exception, MON-1410 round 5)", () => {
    for (const hue of DECISION_HUE_TOKENS) {
      expect(decisionHueColorVar(hue)).toMatch(/^var\(--(status-task-[a-z_]+|decision-hue-cyan)\)$/);
    }
  });

  describe("decisionTypeColorPrefsSchema", () => {
    it("defaults a missing/empty body to the recommended, enabled palette (MON-1336)", () => {
      expect(decisionTypeColorPrefsSchema.parse({})).toEqual(defaultDecisionTypeColorPrefs());
    });

    it("fills in any missing colour with its recommended hue (never silently drops a type)", () => {
      const parsed = decisionTypeColorPrefsSchema.parse({
        enabled: true,
        colors: { grill_question: "red" },
      });
      expect(parsed).toEqual({
        enabled: true,
        colors: {
          grill_question: "red",
          gate_confirmation: RECOMMENDED_DECISION_TYPE_COLORS.gate_confirmation,
          artifact_validation: RECOMMENDED_DECISION_TYPE_COLORS.artifact_validation,
        },
      });
    });

    it("rejects an unknown decision type or hue instead of silently accepting it", () => {
      expect(() => decisionTypeColorPrefsSchema.parse({ colors: { grill_question: "fuchsia" } })).toThrow();
      expect(() => decisionTypeColorPrefsSchema.parse({ colors: { unknown_type: "blue" } })).toThrow();
    });
  });
});
