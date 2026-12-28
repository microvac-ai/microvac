import { describe, expect, it, vi } from "vitest";

const readIdentities = vi.hoisted(() => vi.fn());
vi.mock("@paperclipai/hermes-paperclip-adapter/server", () => ({
  hermesQuotaProfileForAgent: vi.fn(),
  ensureFleetLinks: vi.fn(),
  inferProviderFromModel: vi.fn(),
  parseHermesQuotaSnapshot: vi.fn(),
  readHermesQuotaSnapshot: vi.fn(),
  readHermesQuotaIdentities: readIdentities,
}));

import { hermesQuotaAdapter } from "./adapter.js";

describe("Hermes quota adapter binding", () => {
  it("forwards the profile to the current identity probe", async () => {
    const profile = { hermesHome: "/profiles/example", hermesCommand: "hermes" };
    const identities = [{ provider: "anthropic", identity: "fp:example" }];
    readIdentities.mockResolvedValueOnce(identities);
    expect(await hermesQuotaAdapter.readIdentities!(profile)).toEqual(identities);
    expect(readIdentities).toHaveBeenCalledWith(profile);
  });
});
