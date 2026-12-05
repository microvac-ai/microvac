// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskModeListing } from "@paperclipai/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { TaskModeBadge } from "./TaskModePicker";
import { fallbackTaskModeLabel, loadTaskModes, resetTaskModeStore, setTaskModesForCompany } from "./store";

const core: TaskModeListing[] = [
  { id: "standard", label: "Auto", baseMode: "standard", pluginName: null },
  { id: "planning", label: "Plan", baseMode: "planning", pluginName: null },
  { id: "ask", label: "Ask", baseMode: "ask", pluginName: null },
];
const grilling: TaskModeListing = { id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", pluginName: "wayfinder" };

describe("task mode badge", () => {
  afterEach(() => resetTaskModeStore());

  it("labels a badge from the plugin, or from the id when the plugin is gone", () => {
    setTaskModesForCompany("c1", [...core, grilling]);
    expect(renderToStaticMarkup(<TaskModeBadge companyId="c1" mode="wayfinder.grilling" />)).toContain("Grilling");
    expect(renderToStaticMarkup(<TaskModeBadge companyId="c1" mode="wayfinder.delivery" />)).toContain("Delivery");
    expect(fallbackTaskModeLabel("acme.deep_dive")).toBe("Deep dive");
  });

  it("shows the plugin's French label when the UI is in French", async () => {
    setTaskModesForCompany("c1", [...core, { ...grilling, translations: { fr: { label: "Interrogatoire" } } }]);
    await i18n.changeLanguage("fr");
    try {
      expect(renderToStaticMarkup(<TaskModeBadge companyId="c1" mode="wayfinder.grilling" />)).toContain("Interrogatoire");
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("fetches a company once and keeps the core modes after a failure", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ modes: [...core, grilling] });
    await loadTaskModes("c2", fetcher);
    await loadTaskModes("c2", fetcher);
    await loadTaskModes("c2", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(renderToStaticMarkup(<TaskModeBadge companyId="c2" mode="wayfinder.grilling" />)).toContain("Grilling");
  });
});
