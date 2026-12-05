import { describe, expect, it, vi } from "vitest";
import { resolvePrCiCredential, type PrCiCredentialSources } from "./scheduler-hook.js";

const LEGACY = { token: "legacy", source: "company_secret" as const };

function sources(managed: Awaited<ReturnType<PrCiCredentialSources["managed"]>> | Error): PrCiCredentialSources {
  return {
    issue: vi.fn(async () => ({ responsibleUserId: "user-1", assigneeAgentId: "agent-1" })),
    managed: vi.fn(async () => {
      if (managed instanceof Error) throw managed;
      return managed;
    }),
    legacy: vi.fn(async () => LEGACY),
  };
}

describe("resolvePrCiCredential", () => {
  it("uses the company's GitHub connection for the issue's assignee and responsible user first", async () => {
    const s = sources({ configured: true, credential: { token: "oauth" } });
    await expect(resolvePrCiCredential("co", "issue-1", s)).resolves.toEqual({
      token: "oauth", source: "managed_connection",
    });
    expect(s.managed).toHaveBeenCalledWith("co", { issueId: "issue-1", responsibleUserId: "user-1", agentId: "agent-1" });
    expect(s.legacy).not.toHaveBeenCalled();
  });

  it("falls back to secrets and env when no connection is configured", async () => {
    await expect(resolvePrCiCredential("co", "issue-1", sources({ configured: false }))).resolves.toBe(LEGACY);
  });

  it("falls back when the connection is configured but unusable or throws", async () => {
    await expect(resolvePrCiCredential("co", "issue-1", sources({ configured: true, error: "expired" }))).resolves.toBe(LEGACY);
    await expect(resolvePrCiCredential("co", "issue-1", sources(new Error("db down")))).resolves.toBe(LEGACY);
  });
});
