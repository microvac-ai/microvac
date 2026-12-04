// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskModeListing } from "@paperclipai/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskModeBadge, TaskModePicker } from "./TaskModePicker";
import { fallbackTaskModeLabel, loadTaskModes, resetTaskModeStore, setTaskModesForCompany } from "./store";

const core: TaskModeListing[] = [
  { id: "standard", label: "Auto", baseMode: "standard", pluginName: null },
  { id: "planning", label: "Plan", baseMode: "planning", pluginName: null },
  { id: "ask", label: "Ask", baseMode: "ask", pluginName: null },
];
const grilling: TaskModeListing = { id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", pluginName: "wayfinder" };

describe("task mode picker and badge", () => {
  afterEach(() => resetTaskModeStore());

  it("shows nothing while no plugin mode is active for the company", () => {
    setTaskModesForCompany("c1", core);
    expect(renderToStaticMarkup(<TaskModePicker companyId="c1" value={null} onChange={() => {}} />)).toBe("");
  });

  it("offers the company's plugin modes and marks the chosen one", () => {
    setTaskModesForCompany("c1", [...core, grilling]);
    const html = renderToStaticMarkup(<TaskModePicker companyId="c1" value="wayfinder.grilling" onChange={() => {}} />);
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("Grilling");
    expect(html).not.toContain(">Auto<");
  });

  it("labels a badge from the plugin, or from the id when the plugin is gone", () => {
    setTaskModesForCompany("c1", [...core, grilling]);
    expect(renderToStaticMarkup(<TaskModeBadge companyId="c1" mode="wayfinder.grilling" />)).toContain("Grilling");
    expect(renderToStaticMarkup(<TaskModeBadge companyId="c1" mode="wayfinder.delivery" />)).toContain("Delivery");
    expect(fallbackTaskModeLabel("acme.deep_dive")).toBe("Deep dive");
  });

  it("fetches a company once and keeps the core modes after a failure", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ modes: [...core, grilling] });
    await loadTaskModes("c2", fetcher);
    await loadTaskModes("c2", fetcher);
    await loadTaskModes("c2", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(renderToStaticMarkup(<TaskModePicker companyId="c2" value={null} onChange={() => {}} />)).toContain("Grilling");
  });
});
