import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const readManifest = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

describe("watch-plan checklist ownership", () => {
  it("ships its client with watch-plan and not with the legacy checklist entry", () => {
    const watchPlan = readManifest("../package.json");
    const legacy = readManifest("../../microvac-watch-plan-checklist/package.json");
    expect(watchPlan.exports["./client"]).toBe("./lib/client.js");
    expect(watchPlan.files).toContain("lib");
    expect(watchPlan.dsh.client.inject).toContain("slots");
    expect(legacy.dsh?.client).toBeUndefined();
  });
});
