import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

describe("decision choice colors", () => {
  it("mixes the decision hue without rotating it against neutral surfaces", () => {
    const rules = css.match(/\[data-decision-accent-type\]\[style\*=\"--decision-choice-hue\"\][^{]*\{[^}]*\}/g) ?? [];
    expect(rules).toHaveLength(3);
    for (const rule of rules) {
      expect(rule).not.toContain("color-mix(in oklch");
      expect(rule).toContain("color-mix(in srgb, var(--decision-choice-hue)");
    }
  });
});
