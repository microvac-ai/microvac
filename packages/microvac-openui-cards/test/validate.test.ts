import { describe, expect, it } from "vitest";
import { validatePluginCard } from "../src/index.js";
import { createCardLibrary } from "../src/library.js";
import { MAX_BODY_BYTES, checkAnswer, checkCard } from "../src/validate.js";

const DECISION = `root = Card([ask, plan, budget, opts, more])
ask = Actions([Button("go", "Go with B", true), Button("wait", "Wait")])
plan = Choice("plan", "Plan", ["A", "B"], null, true)
budget = NumberField("budget", "Budget", 0, 1000)
opts = Options([Option("A", "Cheap", ["fast"], ["risky"]), Option("B", "Safe", null, null, true)])
more = Fold("Details", [Text("Some **markdown**"), BarChart(["Q1", "Q2"], [Series("Cost", [1, 2])], "Cost", "k€")])`;

const PRESENTATION = `root = Card([Text("Weekly report"), Table(["Metric", "Value"], [["Runs", 12]])])`;

function errorsOf(body: string): string[] {
  const card = checkCard(body);
  return card.ok ? [] : card.errors;
}

describe("checkCard", () => {
  it("accepts a decision card and lists its buttons and fields", () => {
    const card = checkCard(DECISION);
    expect(card.ok).toBe(true);
    if (!card.ok) return;
    expect(card.buttons).toEqual([
      { id: "go", label: "Go with B" },
      { id: "wait", label: "Wait" },
    ]);
    expect(card.fields.map((field) => field.name)).toEqual(["plan", "budget"]);
  });

  it("accepts a presentation card: no button", () => {
    expect(checkCard(PRESENTATION)).toMatchObject({ ok: true, buttons: [], fields: [] });
  });

  it("returns the parser's errors so the agent can fix the card", () => {
    expect(errorsOf(`root = Card([Foo("x")])`)[0]).toMatch(/Unknown component "Foo"/);
    expect(errorsOf(`root = Card([Text(12)])`)[0]).toMatch(/markdown/);
    expect(errorsOf(`root = Card([Text("hi"`)).toEqual(["The program is incomplete (an unclosed bracket or string)."]);
    expect(errorsOf(`root = Text("hi")`).join(" ")).toMatch(/root = Card/);
  });

  it("checks the props with the library's limits", () => {
    expect(errorsOf(`root = Card([Badges([])])`)[0]).toMatch(/Badges labels/);
    expect(errorsOf(`root = Card([Choice("1bad", "Plan", ["A"]), Actions([Button("go", "Go")])])`)[0]).toMatch(/name/);
    expect(errorsOf(`root = Card([LineChart(["a", "b"], [Series("s", [1])])])`)).toEqual([
      'root.0: series "s" has 1 values for 2 labels.',
    ]);
    expect(errorsOf(`root = Card([Button("go", "Go")])`)).toEqual(["root: Card cannot hold Button (children.0)."]);
  });

  it("refuses HTML, images, state and data queries", () => {
    expect(errorsOf(`root = Card([Text("<script>x</script>")])`)[0]).toMatch(/raw HTML/);
    expect(errorsOf(`root = Card([Text("![x](https://example.com/a.png)")])`)[0]).toMatch(/images/);
    expect(errorsOf(`$open = true\nroot = Card([Text("a")])`)[0]).toMatch(/no \$variables, Query or Mutation/);
    expect(errorsOf(`q = Query("tool", {})\nroot = Card([Text("a")])`)[0]).toMatch(/no \$variables, Query or Mutation/);
  });

  it("refuses duplicate ids and fields without a button", () => {
    expect(errorsOf(`root = Card([Actions([Button("a", "A"), Button("a", "B")])])`)).toEqual(['Two buttons have the id "a".']);
    expect(errorsOf(`root = Card([TextField("why", "Why")])`)[0]).toMatch(/no Button/);
  });

  it("caps the source at 64 KB", () => {
    const huge = `root = Card([Text("${"x".repeat(MAX_BODY_BYTES)}")])`;
    expect(errorsOf(huge)[0]).toMatch(/exceeds/);
  });
});

describe("checkAnswer", () => {
  it("writes the readable summary: button · field = value, then the note", () => {
    expect(checkAnswer(DECISION, { actionId: "go", values: { plan: "B", budget: 300 }, note: " ship it " })).toEqual({
      ok: true,
      summary: "Go with B · plan = B · budget = 300\n\nship it",
    });
  });

  it("refuses unknown actions, unknown fields, bad values and missing required fields", () => {
    expect(checkAnswer(DECISION, { actionId: "nope", values: { plan: "A" } })).toMatchObject({ ok: false });
    expect(checkAnswer(DECISION, { actionId: "go", values: { plan: "A", other: 1 } })).toEqual({
      ok: false,
      errors: ["other is not a field of this card."],
    });
    expect(checkAnswer(DECISION, { actionId: "go", values: { plan: "C", budget: 3000 } })).toEqual({
      ok: false,
      errors: ["plan must be one of its options.", "budget must be at most 1000."],
    });
    expect(checkAnswer(DECISION, { actionId: "wait", values: {} })).toEqual({ ok: false, errors: ["plan is required."] });
  });
});

describe("validatePluginCard (hook handler)", () => {
  const scope = { companyId: "c", issueId: "i", title: "t" };

  it("leaves other plugins' cards alone", () => {
    const value = { status: "unhandled" as const };
    expect(validatePluginCard(value, { ...scope, phase: "create", payload: { plugin: "other", type: "x", body: "" } })).toBe(value);
  });

  it("declares the buttons as actions at creation, none for a presentation card", () => {
    const create = (body: string) =>
      validatePluginCard({ status: "unhandled" }, { ...scope, phase: "create", payload: { plugin: "openui-cards", type: "openui", body } });
    expect(create(DECISION)).toEqual({ status: "valid", actions: ["go", "wait"] });
    expect(create(PRESENTATION)).toEqual({ status: "valid", actions: [] });
    expect(create(`root = Card([Foo()])`)).toMatchObject({ status: "invalid" });
  });

  it("checks the answer and gives the summary at respond", () => {
    expect(
      validatePluginCard(
        { status: "unhandled" },
        {
          ...scope,
          phase: "respond",
          payload: { plugin: "openui-cards", type: "openui", body: DECISION },
          response: { actionId: "go", values: { plan: "B" } },
        },
      ),
    ).toEqual({ status: "valid", summary: "Go with B · plan = B" });
  });
});

describe("library", () => {
  it("defines every component once, with the Card root", () => {
    const library = createCardLibrary();
    expect(library.root).toBe("Card");
    expect(Object.keys(library.components).sort()).toEqual(
      [
        "Actions",
        "BarChart",
        "Badges",
        "Callout",
        "Card",
        "Checkboxes",
        "Choice",
        "Fold",
        "LineChart",
        "List",
        "NumberField",
        "Option",
        "Options",
        "Series",
        "Tab",
        "Table",
        "Tabs",
        "Text",
        "TextField",
        "Button",
      ].sort(),
    );
  });
});
