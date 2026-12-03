import { describe, expect, it } from "vitest";
import type { MicrovacUpdateStatus } from "@paperclipai/shared";
import { needsAttention } from "./useCoreUpdates";

const status = (overrides: Partial<MicrovacUpdateStatus>) =>
  ({ installMode: "managed", updateAvailable: false, run: null, ...overrides }) as MicrovacUpdateStatus;

describe("core update notice", () => {
  it("flags a new version or an update that did not complete, on managed installs only", () => {
    expect(needsAttention(null)).toBe(false);
    expect(needsAttention(status({}))).toBe(false);
    expect(needsAttention(status({ updateAvailable: true }))).toBe(true);
    expect(needsAttention(status({ installMode: "source", updateAvailable: true }))).toBe(false);
    for (const state of ["failed", "rolled_back", "drain_timeout"] as const) {
      expect(needsAttention(status({ run: { state } as MicrovacUpdateStatus["run"] }))).toBe(true);
    }
    expect(needsAttention(status({ run: { state: "succeeded" } as MicrovacUpdateStatus["run"] }))).toBe(false);
  });
});
