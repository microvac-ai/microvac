// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskModeListing } from "@paperclipai/shared";
import { afterEach, describe, expect, it } from "vitest";
import { TaskModeSelector } from "./TaskModeSelector";
import { resetTaskModeStore, setTaskModesForCompany } from "./store";

const core: TaskModeListing[] = [
  { id: "standard", label: "Auto", baseMode: "standard", pluginName: null },
  { id: "planning", label: "Plan", baseMode: "planning", pluginName: null },
  { id: "ask", label: "Ask", baseMode: "ask", pluginName: null },
];
const grilling: TaskModeListing = { id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", pluginName: "wayfinder" };

describe("TaskModeSelector trigger", () => {
  afterEach(() => resetTaskModeStore());

  it("shows the active core mode's own label and tone, not a generic one", () => {
    setTaskModesForCompany("c1", core);
    const markup = renderToStaticMarkup(<TaskModeSelector companyId="c1" value="planning" onChange={() => {}} />);
    expect(markup).toContain("Plan mode");
    expect(markup).toContain("amber");
  });

  it("shows a plugin mode's label with the shared plugin tone", () => {
    setTaskModesForCompany("c1", [...core, grilling]);
    const markup = renderToStaticMarkup(<TaskModeSelector companyId="c1" value="wayfinder.grilling" onChange={() => {}} />);
    expect(markup).toContain("Grilling");
    expect(markup).toContain("violet");
  });

  it("falls back to the raw id when the mode is unknown (e.g. a disabled plugin)", () => {
    setTaskModesForCompany("c1", core);
    const markup = renderToStaticMarkup(<TaskModeSelector companyId="c1" value="wayfinder.delivery" onChange={() => {}} />);
    expect(markup).toContain("wayfinder.delivery");
  });

  it("renders disabled when asked to", () => {
    setTaskModesForCompany("c1", core);
    const markup = renderToStaticMarkup(<TaskModeSelector companyId="c1" value="standard" onChange={() => {}} disabled />);
    expect(markup).toContain("disabled");
  });
});
