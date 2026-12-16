import { describe, expect, it } from "vitest";
import type { HomeDashboardRow } from "@paperclipai/shared";
import { applyHomeDisplayPrefs, DEFAULT_HOME_DISPLAY_PREFS } from "./displayPrefs";

function row(overrides: Partial<HomeDashboardRow>): HomeDashboardRow {
  return {
    kind: "project",
    id: "p1",
    name: "Alpha",
    lastActivityAt: null,
    closed7d: 0,
    open: 0,
    blocked: 0,
    delivery: null,
    ...overrides,
  } as HomeDashboardRow;
}

describe("applyHomeDisplayPrefs", () => {
  it("sorts by most recent activity first when sortBy is activity", () => {
    const rows = [
      row({ id: "old", name: "Old", lastActivityAt: "2024-01-01T00:00:00.000Z" }),
      row({ id: "new", name: "New", lastActivityAt: "2024-06-01T00:00:00.000Z" }),
    ];
    const result = applyHomeDisplayPrefs(rows, DEFAULT_HOME_DISPLAY_PREFS, new Set());
    expect(result.map((r) => r.id)).toEqual(["new", "old"]);
  });

  it("sorts alphabetically by name when sortBy is name", () => {
    const rows = [
      row({ id: "b", name: "Bravo", lastActivityAt: "2024-01-01T00:00:00.000Z" }),
      row({ id: "a", name: "Alpha", lastActivityAt: "2024-06-01T00:00:00.000Z" }),
    ];
    const result = applyHomeDisplayPrefs(rows, { ...DEFAULT_HOME_DISPLAY_PREFS, sortBy: "name", favoritesFirst: false }, new Set());
    expect(result.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("puts favorited rows first regardless of activity", () => {
    const rows = [
      row({ id: "fav", name: "Fav", lastActivityAt: "2024-01-01T00:00:00.000Z" }),
      row({ id: "recent", name: "Recent", lastActivityAt: "2024-06-01T00:00:00.000Z" }),
    ];
    const result = applyHomeDisplayPrefs(rows, DEFAULT_HOME_DISPLAY_PREFS, new Set(["fav"]));
    expect(result.map((r) => r.id)).toEqual(["fav", "recent"]);
  });

  it("hides rows with no recorded activity when hideInactive is set", () => {
    const rows = [row({ id: "active", lastActivityAt: "2024-01-01T00:00:00.000Z" }), row({ id: "inactive", lastActivityAt: null })];
    const result = applyHomeDisplayPrefs(rows, { ...DEFAULT_HOME_DISPLAY_PREFS, hideInactive: true }, new Set());
    expect(result.map((r) => r.id)).toEqual(["active"]);
  });

  it("keeps inactive rows last when hideInactive is off, sorted by activity", () => {
    const rows = [row({ id: "inactive", lastActivityAt: null }), row({ id: "active", lastActivityAt: "2024-01-01T00:00:00.000Z" })];
    const result = applyHomeDisplayPrefs(rows, { ...DEFAULT_HOME_DISPLAY_PREFS, favoritesFirst: false }, new Set());
    expect(result.map((r) => r.id)).toEqual(["active", "inactive"]);
  });
});
