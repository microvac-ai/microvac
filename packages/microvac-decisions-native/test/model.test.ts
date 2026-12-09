import { describe, expect, it } from "vitest";
import {
  collectDecisions,
  decisionTypeLabel,
  groupDecisions,
  nextOpenKey,
  parseCardParam,
  snoozePresets,
  sortDecisions,
} from "../src/model.js";
import type { AttentionItem } from "../src/types.js";

const NOW = Date.parse("2026-12-02T12:00:00Z");

function item(id: string, extra: Partial<AttentionItem> = {}): AttentionItem {
  return {
    id: `issue_thread_interaction:${id}`,
    sourceKind: "issue_thread_interaction",
    subject: { id, title: id, identifier: null, href: null, metadata: { interactionKind: "ask_user_questions" } },
    whyNow: "",
    dismissalKey: `k:${id}`,
    dismissal: null,
    activityAt: "2026-12-02T09:00:00Z",
    createdAt: "2026-12-02T09:00:00Z",
    relatedIssue: null,
    project: null,
    originAgentName: null,
    archivedAt: null,
    snoozedUntil: null,
    detail: null,
    severity: "medium",
    ...extra,
  };
}

describe("decisions-native model", () => {
  it("merges the three views into one list, for-you first wins, and keeps decisions only", () => {
    const shared = item("a");
    const { open, snoozed } = collectDecisions(
      {
        mine: [shared],
        unassigned: [item("b")],
        company: [shared, item("c", { sourceKind: "budget_alert" }), item("x", { sourceKind: "failed_run" })],
      },
      NOW,
    );
    expect(open.map((decision) => [decision.key, decision.marker])).toEqual([
      ["issue_thread_interaction:a", "for-you"],
      ["issue_thread_interaction:b", "anyone"],
      ["budget_alert:c", "anyone"],
    ]);
    expect(snoozed).toEqual([]);
  });

  it("drops archived, dismissed and automatic cards; splits snoozed ones by triage or Inbox snooze", () => {
    const { open, snoozed } = collectDecisions(
      {
        company: [
          item("archived", { archivedAt: "2026-12-01T00:00:00Z" }),
          item("dismissed", { dismissal: { kind: "dismiss", snoozedUntil: null, isActive: true } }),
          item("auto", { providerLimit: { state: "waiting" } }),
          item("triage", { snoozedUntil: "2026-12-03T09:00:00Z" }),
          item("inbox", { dismissal: { kind: "snooze", snoozedUntil: "2026-12-02T15:00:00Z", isActive: true } }),
          item("expired", { snoozedUntil: "2026-12-01T09:00:00Z" }),
        ],
      },
      NOW,
    );
    expect(open.map((decision) => decision.item.subject.id)).toEqual(["expired"]);
    expect(snoozed.map((decision) => [decision.item.subject.id, decision.snoozeSource])).toEqual([
      ["inbox", "inbox"],
      ["triage", "triage"],
    ]);
  });

  it("folds obligation evidence with the fold it is given", () => {
    const { open } = collectDecisions({ company: [item("lead"), item("evidence")] }, NOW, (items) => ({ cards: items.slice(0, 1) }));
    expect(open.map((decision) => decision.item.subject.id)).toEqual(["lead"]);
  });

  it("groups by project, cards without one last; sorts oldest or newest first", () => {
    const project = { id: "p", name: "Microvac", color: null, icon: null };
    const { open } = collectDecisions(
      {
        company: [
          item("old", { createdAt: "2026-12-01T09:00:00Z" }),
          item("new", { createdAt: "2026-12-02T09:00:00Z", project }),
        ],
      },
      NOW,
    );
    expect(groupDecisions(open, "project", "oldest").map((group) => group.label)).toEqual(["Microvac", "No project"]);
    expect(sortDecisions(open, "newest").map((decision) => decision.item.subject.id)).toEqual(["new", "old"]);
    expect(groupDecisions(open, "none", "oldest")).toHaveLength(1);
  });

  it("names the card's type", () => {
    expect(decisionTypeLabel(item("a"))).toBe("Question");
    expect(decisionTypeLabel(item("b", { sourceKind: "join_request" }))).toBeTruthy();
  });

  it("opens the following card after an answer, else the previous one", () => {
    expect(nextOpenKey(["a", "b", "c"], "b", ["a", "c"])).toBe("c");
    expect(nextOpenKey(["a", "b", "c"], "c", ["a", "b"])).toBe("b");
    expect(nextOpenKey(["a"], "a", [])).toBeNull();
  });

  it("reads ?card=<kind>:<id>", () => {
    expect(parseCardParam("approval:42")).toBe("approval:42");
    expect(parseCardParam("approval:")).toBeNull();
    expect(parseCardParam(null)).toBeNull();
  });

  it("offers 3 hours, tomorrow 9:00, next Monday 9:00 and one week", () => {
    const wednesday = new Date(2026, 11, 2, 14, 30);
    const presets = snoozePresets(wednesday);
    expect(presets.map((preset) => preset.key)).toEqual(["3h", "tomorrow", "monday", "week"]);
    expect(presets[1]!.until).toEqual(new Date(2026, 11, 3, 9, 0));
    expect(presets[2]!.until).toEqual(new Date(2026, 11, 7, 9, 0));
    const monday = snoozePresets(new Date(2026, 11, 7, 8, 0));
    expect(monday[2]!.until).toEqual(new Date(2026, 11, 14, 9, 0));
  });
});
