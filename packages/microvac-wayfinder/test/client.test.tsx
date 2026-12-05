import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { apply, MAP_MODE, MapOccupant, name, TASK_MODE_TAB_SLOT } from "../src/client.js";
import { MapTab, MapView } from "../src/map.js";
import { buildMap } from "../src/map-model.js";

const context = {
  companyId: "c1",
  issueId: "i1",
  identifier: "MON-1",
  workMode: MAP_MODE,
  taskHref: (ref: string) => `/MON/issues/${ref}`,
  openTask: vi.fn(),
};

describe("client face", () => {
  it("puts the Map in the task mode tab list slot under its own id", () => {
    const registered: { name: string; id?: string }[] = [];
    apply({
      slots: {
        register(options) {
          registered.push(options);
          return () => {};
        },
      },
      effect: (start) => start(),
    });
    expect(registered).toEqual([{ name: TASK_MODE_TAB_SLOT, id: name }]);
  });

  it("renders the Map on Wayfinder tasks only", () => {
    expect((MapOccupant({ context }) as { type?: unknown } | null)?.type).toBe(MapTab);
    expect(MapOccupant({ context: { ...context, workMode: "wayfinder.grilling" } })).toBeNull();
    expect(MapOccupant({})).toBeNull();
  });

  it("shows progress, open questions, the plan and the groups with task links", () => {
    const map = buildMap(
      [
        { id: "2", identifier: "MON-2", title: "Settle storage", status: "todo", workMode: "wayfinder.grilling" },
        { id: "3", identifier: "MON-3", title: "Plan it", status: "done", workMode: "planning" },
      ],
      new Map([["2", [{ id: "q", kind: "ask_user_questions", status: "pending", payload: { title: "Storage", questions: [{ prompt: "Which store?" }] } }]]]),
      [],
    );
    const html = renderToStaticMarkup(<MapView map={map} context={context} />);
    expect(html).toContain("1 / 2 done");
    expect(html).toContain("Which store?");
    expect(html).toContain('href="/MON/issues/MON-2"');
    expect(html).toContain("Grilling");
    expect(html).toContain("No plan document");
  });
});
