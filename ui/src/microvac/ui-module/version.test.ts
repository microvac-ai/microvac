// @vitest-environment node
import { describe, expect, it } from "vitest";
import { MICROVAC_UI_VERSION, requireVersion, satisfies } from "./version";

describe("Microvac UI version", () => {
  it("matches caret, tilde, comparison and exact ranges as npm does", () => {
    expect(satisfies("1.4.2", "^1.0.0")).toBe(true);
    expect(satisfies("2.0.0", "^1.0.0")).toBe(false);
    expect(satisfies("0.9.0", "^1.0.0")).toBe(false);
    expect(satisfies("0.2.5", "^0.2.0")).toBe(true);
    expect(satisfies("0.3.0", "^0.2.0")).toBe(false);
    expect(satisfies("1.2.9", "~1.2.0")).toBe(true);
    expect(satisfies("1.3.0", "~1.2.0")).toBe(false);
    expect(satisfies("1.5.0", ">=1.0.0 <2.0.0")).toBe(true);
    expect(satisfies("2.0.0", ">=1.0.0 <2.0.0")).toBe(false);
    expect(satisfies("1.0.0", "1.0.0")).toBe(true);
    expect(satisfies("1.0.1", "=1.0.0")).toBe(false);
    expect(satisfies("3.0.0", "^1.0.0 || ^3.0.0")).toBe(true);
    expect(satisfies("3.0.0", "*")).toBe(true);
  });

  it("is 1.16: query view, select popover, resizable panes and error helpers were added, so plugins on 1.0 through 1.15 still start", () => {
    expect(MICROVAC_UI_VERSION).toBe("1.16.0");
    expect(satisfies(MICROVAC_UI_VERSION, "^1.13.0")).toBe(true);
    expect(satisfies(MICROVAC_UI_VERSION, "^1.0.0")).toBe(true);
    expect(satisfies(MICROVAC_UI_VERSION, "^1.15.0")).toBe(true);
  });

  it("rejects a malformed range instead of accepting it", () => {
    expect(() => satisfies("1.0.0", "^banana")).toThrow(/invalid version range/);
  });

  it("lets a plugin start when the page satisfies its range, and names both versions otherwise", () => {
    expect(() => requireVersion(`^${MICROVAC_UI_VERSION}`, "@x/ok")).not.toThrow();
    expect(() => requireVersion("^99.0.0", "@x/future")).toThrow(
      `@x/future needs Microvac UI ^99.0.0; this page provides ${MICROVAC_UI_VERSION}`,
    );
  });
});
