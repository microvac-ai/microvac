import { describe, expect, it, vi } from "vitest";
import { resolvePrCiCredential } from "../src/index.js";

const legacy = { token: "legacy", source: "company_secret" as const };

describe("resolvePrCiCredential", () => {
  it("uses the managed credential with the issue's identities", async () => {
    const sources = {
      issue: vi.fn(async () => ({ responsibleUserId: "user-1", assigneeAgentId: "agent-1" })),
      managed: vi.fn(async () => ({ configured: true, credential: { token: "managed" } })),
      legacy: vi.fn(async () => legacy),
    };
    await expect(resolvePrCiCredential("co", "issue-1", sources)).resolves.toEqual({ token: "managed", source: "managed_connection" });
    expect(sources.managed).toHaveBeenCalledWith("co", { issueId: "issue-1", responsibleUserId: "user-1", agentId: "agent-1" });
    expect(sources.legacy).not.toHaveBeenCalled();
  });

  it("falls back when the managed connection is missing, unusable, or throws", async () => {
    for (const managed of [
      async () => ({ configured: false }),
      async () => ({ configured: true, error: "expired" }),
      async () => { throw new Error("connection unavailable"); },
    ]) {
      const sources = {
        issue: async () => null,
        managed: vi.fn(managed),
        legacy: vi.fn(async () => legacy),
      };
      await expect(resolvePrCiCredential("co", "issue-1", sources)).resolves.toEqual(legacy);
      expect(sources.managed).toHaveBeenCalledWith("co", { issueId: "issue-1", responsibleUserId: null, agentId: null });
      expect(sources.legacy).toHaveBeenCalledWith("co");
    }
  });
});
