import { describe, expect, it } from "vitest";
import { manualPauseState, pausedProjectsLast, resumeAtFromDay, snoozeShortcutDay } from "./state";

const project = (id: string, fields: Record<string, unknown> = {}) =>
  ({ id, pausedAt: null, pauseReason: null, resumeAt: null, pauseNote: null, ...fields }) as never;

describe("manual project pause state", () => {
  it("tells a pause, a snooze and a budget hold apart", () => {
    expect(manualPauseState(project("a"))).toBeNull();
    expect(manualPauseState(project("b", { pausedAt: new Date(), pauseReason: "budget" }))).toBeNull();
    expect(manualPauseState(project("c", { pausedAt: new Date(), pauseReason: "manual", pauseNote: "Holiday" })))
      .toEqual({ kind: "paused", note: "Holiday" });
    expect(manualPauseState(project("d", { pausedAt: new Date(), pauseReason: "manual", resumeAt: "2027-06-01T00:00:00Z" })))
      .toEqual({ kind: "snoozed", resumeAt: new Date("2027-06-01T00:00:00Z"), note: null });
  });

  it("moves paused projects to the end and keeps both orders", () => {
    const list = [
      project("a", { pausedAt: new Date(), pauseReason: "manual" }),
      project("b"),
      project("c", { pausedAt: new Date(), pauseReason: "budget" }),
      project("d", { pausedAt: new Date(), pauseReason: "manual", resumeAt: new Date() }),
      project("e"),
    ];
    expect(pausedProjectsLast(list).map((p: { id: string }) => p.id)).toEqual(["b", "c", "e", "a", "d"]);
    const none = [project("x"), project("y")];
    expect(pausedProjectsLast(none)).toBe(none);
  });

  it("computes the snooze shortcuts as local days, clamping month ends", () => {
    const now = new Date(2026, 11, 10, 15, 30);
    expect(snoozeShortcutDay("1w", now)).toBe("2026-12-17");
    expect(snoozeShortcutDay("1m", now)).toBe("2027-01-10");
    expect(snoozeShortcutDay("3m", now)).toBe("2027-03-10");
    expect(snoozeShortcutDay("6m", now)).toBe("2027-06-10");
    expect(snoozeShortcutDay("1m", new Date(2027, 0, 31))).toBe("2027-02-28");
    expect(resumeAtFromDay("2027-06-10")).toEqual(new Date(2027, 5, 10));
  });
});
