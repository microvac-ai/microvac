// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { MICROVAC_TASK_MODE_TAB_SLOT } from "@paperclipai/shared";
import { MICROVAC_SLOTS } from "../kernel/paperclip-slots";
import { resetTaskModeStore, setTaskModesForCompany } from "./store";
import { useTaskModeTab } from "./ModeTab";

function Probe({ workMode }: { workMode: string | null }) {
  const tab = useTaskModeTab("c1", workMode);
  return <span>{tab ? `${tab.value}:${tab.label}` : "none"}</span>;
}

describe("task mode tab", () => {
  afterEach(() => resetTaskModeStore());

  it("is declared as a Microvac slot", () => {
    expect(MICROVAC_SLOTS).toContain(MICROVAC_TASK_MODE_TAB_SLOT);
  });

  it("shows the tab of the task's mode, nothing for modes without one", () => {
    setTaskModesForCompany("c1", [
      { id: "wayfinder.map", label: "Wayfinder", baseMode: "standard", tab: { label: "Map" }, pluginName: "@microvac/plugin-wayfinder" },
      { id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", pluginName: "@microvac/plugin-wayfinder" },
    ]);
    expect(renderToStaticMarkup(<Probe workMode="wayfinder.map" />)).toContain("mode-tab:Map");
    expect(renderToStaticMarkup(<Probe workMode="wayfinder.grilling" />)).toContain("none");
    expect(renderToStaticMarkup(<Probe workMode="standard" />)).toContain("none");
    expect(renderToStaticMarkup(<Probe workMode={null} />)).toContain("none");
  });

  it("shows nothing once the plugin's modes are gone", () => {
    setTaskModesForCompany("c1", []);
    expect(renderToStaticMarkup(<Probe workMode="wayfinder.map" />)).toContain("none");
  });
});
