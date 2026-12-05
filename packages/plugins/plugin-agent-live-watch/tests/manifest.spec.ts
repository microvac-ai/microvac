import { describe, expect, it } from "vitest";
import manifest, { EXPORT_NAMES, PLUGIN_ID, SLOT_IDS } from "../src/manifest.js";

describe("agent-live-watch manifest", () => {
  it("declares only the detailTab UI capability it needs", () => {
    expect(manifest.id).toBe(PLUGIN_ID);
    expect(manifest.capabilities).toEqual(["ui.detailTab.register"]);
  });

  it("registers a single issue-scoped detail tab slot", () => {
    expect(manifest.ui?.slots).toHaveLength(1);
    const [slot] = manifest.ui!.slots!;
    expect(slot).toMatchObject({
      type: "detailTab",
      id: SLOT_IDS.issueDetailTab,
      exportName: EXPORT_NAMES.issueDetailTab,
      entityTypes: ["issue"],
    });
  });

  it("ships worker and ui entrypoints so it can be discovered as a bundled plugin", () => {
    expect(manifest.entrypoints.worker).toBe("./dist/worker.js");
    expect(manifest.entrypoints.ui).toBe("./dist/ui");
  });
});
