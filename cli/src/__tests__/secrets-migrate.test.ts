import { describe, expect, it } from "vitest";
import { formatMigrationReport } from "../commands/client/secrets.js";

describe("microvac secrets migrate report (ADR 0023)", () => {
  const report = {
    vaultId: "v-1",
    provider: "bitwarden_password_manager",
    dryRun: true,
    migrated: [{ id: "s-1", name: "OPENAI_API_KEY", version: 2 }],
    skipped: [{ id: "s-2", name: "BW_CLIENT_ID", reason: "vault_credential" }],
    failed: [],
  };

  it("lists names and reasons on a dry run", () => {
    expect(formatMigrationReport(report)).toBe([
      "Dry run: would move 1 secret(s) to bitwarden_password_manager vault v-1",
      "  ~ OPENAI_API_KEY (s-1)",
      "Skipped 1:",
      "  - BW_CLIENT_ID (vault_credential)",
      "Run again without --dry-run to move them.",
    ].join("\n"));
  });

  it("reports failures after a real run", () => {
    const text = formatMigrationReport({ ...report, dryRun: false, skipped: [], failed: [{ id: "s-3", name: "X", error: "Vault is sealed" }] });
    expect(text).toContain("Moved 1 secret(s)");
    expect(text).toContain("  ! X: Vault is sealed");
    expect(text).not.toContain("--dry-run");
  });
});
