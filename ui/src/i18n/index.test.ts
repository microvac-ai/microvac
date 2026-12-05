// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { resolveBrowserLocale, setLocale } from "./index";

describe("resolveBrowserLocale", () => {
  it("picks an exact locale tag match first", () => {
    expect(resolveBrowserLocale(["fr-FR", "en"])).toBe("fr");
  });

  it("falls back to the base language when only a region tag matches", () => {
    expect(resolveBrowserLocale(["de-DE", "fr-CA"])).toBe("de");
  });

  it("defaults to English when nothing shipped matches", () => {
    expect(resolveBrowserLocale(["xx-XX"])).toBe("en");
  });

  it("defaults to English for an empty language list", () => {
    expect(resolveBrowserLocale([])).toBe("en");
  });
});

describe("setLocale", () => {
  it("sets the page language", async () => {
    setLocale("fr");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.documentElement.lang).toBe("fr");
    setLocale("en");
  });
});
