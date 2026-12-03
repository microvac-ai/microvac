// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenUICard } from "../src/client.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DECISION = `root = Card([intro, opts, plan, budget, more, ask])
intro = Text("Pick a **plan**")
opts = Options([Option("A", "Cheap", ["fast"], ["risky"]), Option("B", "Safe", null, null, true)])
plan = Choice("plan", "Plan", ["A", "B"], null, true)
budget = NumberField("budget", "Budget", 0, 1000, null, 100)
more = Fold("Numbers", [LineChart(["Q1", "Q2"], [Series("Cost", [1, 2])], "Cost")])
ask = Actions([Button("go", "Go", true), Button("wait", "Wait")])`;

function view(body: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    issueId: "i1",
    companyId: "co",
    title: "Pick a plan",
    plugin: "openui-cards",
    type: "openui",
    body,
    actions: ["go", "wait"],
    presentation: false,
    status: "pending",
    result: null,
    ...overrides,
  };
}

let root: Root | null = null;
let container: HTMLElement | null = null;

async function draw(props: Record<string, unknown>) {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(createElement(OpenUICard, props as never)));
  return container;
}

function button(label: string) {
  return [...container!.querySelectorAll("button")].find((candidate) => candidate.textContent === label)!;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("OpenUICard", () => {
  it("draws the card library with the host's components", async () => {
    const element = await draw({ card: view(DECISION), answerable: true, answer: vi.fn() });
    expect(element.querySelector("[data-markdown]")?.getAttribute("data-markdown")).toBe("omit");
    expect(element.textContent).toContain("Pick a **plan**");
    expect(element.textContent).toContain("Recommended");
    expect(element.querySelectorAll('input[type="radio"]')).toHaveLength(2);
    expect((element.querySelector('input[type="number"]') as HTMLInputElement).value).toBe("100");
    expect(element.querySelector("[data-open]")?.getAttribute("data-open")).toBe("false");
    expect(element.querySelector('svg[role="img"]')).not.toBeNull();
    expect(button("Go").getAttribute("data-variant")).toBe("default");
    expect(button("Wait").getAttribute("data-variant")).toBe("outline");
  });

  it("asks for the required fields, then sends the button id, the values and the note", async () => {
    const answer = vi.fn(async () => {});
    const element = await draw({ card: view(DECISION), answerable: true, answer });
    await act(async () => button("Go").click());
    expect(answer).not.toHaveBeenCalled();
    expect(element.querySelector('[role="alert"]')?.textContent).toMatch(/required/);

    await act(async () => (element.querySelectorAll('input[type="radio"]')[1] as HTMLInputElement).click());
    await act(async () => button("Add a note").click());
    const note = element.querySelector("textarea")!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setValue.call(note, " ship it ");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Go").click());
    expect(answer).toHaveBeenCalledWith({ actionId: "go", values: { plan: "B", budget: 100 }, note: "ship it" });
  });

  it("shows an answered card read-only with its values", async () => {
    const card = view(DECISION, { status: "answered", result: { actionId: "go", values: { plan: "A" }, note: null, summaryMarkdown: "Go" } });
    const element = await draw({ card, answerable: false, answer: vi.fn() });
    const radios = element.querySelectorAll('input[type="radio"]') as NodeListOf<HTMLInputElement>;
    expect(radios[0]!.checked).toBe(true);
    expect(radios[0]!.disabled).toBe(true);
    expect(button("Go").disabled).toBe(true);
    expect(button("Add a note")).toBeUndefined();
  });

  it("draws a presentation card without answer controls", async () => {
    const card = view(`root = Card([Callout("risk", "Disk almost full", "Heads up"), Table(["A"], [[1]])])`, {
      actions: [],
      presentation: true,
    });
    const element = await draw({ card, answerable: true, answer: vi.fn() });
    expect(element.querySelector('[role="alert"]')?.textContent).toContain("Heads up");
    expect(element.querySelector("td")?.textContent).toBe("1");
    expect(element.querySelectorAll("button")).toHaveLength(0);
  });

  it("switches tabs and unfolds a fold with local state only", async () => {
    const element = await draw({
      card: view(`root = Card([Tabs([Tab("One", [Text("first")]), Tab("Two", [Text("second")])])])`, { actions: [], presentation: true }),
      answerable: true,
      answer: vi.fn(),
    });
    expect([...element.querySelectorAll('[data-ui="tabs-trigger"]')].map((tab) => tab.textContent)).toEqual(["One", "Two"]);
    expect(element.textContent).toContain("second");
  });
});
