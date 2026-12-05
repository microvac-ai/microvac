import { describe, expect, it } from "vitest";
import { buildMap, grillingChildren, type MapChild, type MapInteraction } from "../src/map-model.js";

const child = (id: string, workMode: string | null, status = "todo"): MapChild => ({
  id,
  identifier: `MON-${id}`,
  title: `Task ${id}`,
  status,
  workMode,
});

const card = (id: string, status = "pending", kind = "ask_user_questions"): MapInteraction => ({
  id,
  kind,
  status,
  payload: { title: `Card ${id}`, questions: [{ prompt: "Which store?" }, { prompt: "Which region?" }] },
});

describe("Wayfinder map", () => {
  const children = [
    child("1", "wayfinder.delivery", "in_progress"),
    child("2", "wayfinder.grilling"),
    child("3", "planning", "done"),
    child("4", "wayfinder.research", "done"),
    child("5", "standard", "cancelled"),
    child("6", "wayfinder.grilling", "done"),
  ];

  it("groups children by mode in Map order, other modes last", () => {
    const map = buildMap(children, new Map(), []);
    expect(map.groups.map((group) => [group.labelKey, group.tasks.map((task) => task.ref)])).toEqual([
      ["group.grilling", ["MON-2", "MON-6"]],
      ["group.research", ["MON-4"]],
      ["group.plan", ["MON-3"]],
      ["group.delivery", ["MON-1"]],
      ["group.other", ["MON-5"]],
    ]);
  });

  it("counts progress over children that are not cancelled", () => {
    expect(buildMap(children, new Map(), []).progress).toEqual({ done: 3, total: 5 });
  });

  it("lists pending question cards of unfinished Grilling children only", () => {
    const interactions = new Map<string, MapInteraction[]>([
      ["2", [card("a"), card("b", "answered"), card("c", "pending", "request_confirmation")]],
      ["6", [card("d")]],
      ["1", [card("e")]],
    ]);
    const map = buildMap(children, interactions, []);
    expect(map.questions).toEqual([
      expect.objectContaining({ interactionId: "a", title: "Card a", prompts: ["Which store?", "Which region?"] }),
    ]);
    expect(map.questions[0]!.task.ref).toBe("MON-2");
    expect(grillingChildren(children).map((entry) => entry.id)).toEqual(["2"]);
  });

  it("shows the plan: plan documents of children and Plan tasks", () => {
    const map = buildMap(children, new Map(), [
      { issueId: "6", document: { title: "Storage plan" } },
      { issueId: "1", document: null },
    ]);
    expect(map.plans.map((plan) => [plan.task.ref, plan.documentTitle])).toEqual([
      ["MON-3", null],
      ["MON-6", "Storage plan"],
    ]);
  });

  it("is empty without children", () => {
    expect(buildMap([], new Map(), [])).toEqual({ groups: [], questions: [], plans: [], progress: { done: 0, total: 0 } });
  });
});
