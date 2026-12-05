// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  DECISION_CARD_TYPES,
  RECOMMENDED_DECISION_TYPE_COLORS,
  decisionCardTypeForKind,
  decisionHueColorVar,
  readDecisionTypeColorPrefs,
  writeDecisionTypeColorPrefs,
} from "./decision-type-colors";

describe("decisionCardTypeForKind", () => {
  it("maps the three native kind-based decision types", () => {
    expect(decisionCardTypeForKind("ask_user_questions")).toBe("grill_question");
    expect(decisionCardTypeForKind("request_confirmation")).toBe("gate_confirmation");
    expect(decisionCardTypeForKind("request_item_verdicts")).toBe("artifact_validation");
  });

  it("returns null for kinds the feature does not colour (status-only)", () => {
    expect(decisionCardTypeForKind("suggest_tasks")).toBeNull();
    expect(decisionCardTypeForKind("connection_intent")).toBeNull();
  });
});

describe("decisionHueColorVar", () => {
  it("only ever resolves to an existing systematic status token", () => {
    for (const hue of ["neutral", "blue", "amber", "violet", "green", "red"] as const) {
      expect(decisionHueColorVar(hue)).toMatch(/^var\(--status-task-\w+\)$/);
    }
  });
});

describe("decision type colour prefs persistence", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("defaults to disabled with the recommended mapping", () => {
    const prefs = readDecisionTypeColorPrefs();
    expect(prefs.enabled).toBe(false);
    expect(prefs.colors).toEqual(RECOMMENDED_DECISION_TYPE_COLORS);
  });

  it("round-trips an enabled, customised mapping", () => {
    writeDecisionTypeColorPrefs({
      enabled: true,
      colors: { ...RECOMMENDED_DECISION_TYPE_COLORS, grill_question: "red" },
    });
    const prefs = readDecisionTypeColorPrefs();
    expect(prefs.enabled).toBe(true);
    expect(prefs.colors.grill_question).toBe("red");
  });

  it("ignores an invalid hue stored out-of-band and falls back to the recommendation", () => {
    window.localStorage.setItem(
      "paperclip.decisionTypeColors",
      JSON.stringify({ enabled: true, colors: { grill_question: "not-a-real-hue" } }),
    );
    const prefs = readDecisionTypeColorPrefs();
    expect(prefs.colors.grill_question).toBe(RECOMMENDED_DECISION_TYPE_COLORS.grill_question);
  });

  it("tolerates corrupt JSON in storage", () => {
    window.localStorage.setItem("paperclip.decisionTypeColors", "{not json");
    expect(() => readDecisionTypeColorPrefs()).not.toThrow();
    expect(readDecisionTypeColorPrefs().enabled).toBe(false);
  });

  it("covers every native decision card type", () => {
    expect(DECISION_CARD_TYPES).toHaveLength(3);
    for (const type of DECISION_CARD_TYPES) {
      expect(RECOMMENDED_DECISION_TYPE_COLORS[type]).toBeDefined();
    }
  });
});
