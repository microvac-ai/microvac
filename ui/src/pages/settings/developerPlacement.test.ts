import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEVELOPER_KEYS } from "./settingsTaxonomy";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES_DIR = path.resolve(__dirname, "..");

const experimentalSource = readFileSync(
  path.join(PAGES_DIR, "InstanceExperimentalSettings.tsx"),
  "utf8",
);
const developerSource = readFileSync(
  path.join(PAGES_DIR, "CompanyDeveloperSettings.tsx"),
  "utf8",
);

/**
 * MON-1632.6: every `DEVELOPER_KEYS` toggle card must render on
 * `CompanyDeveloperSettings` and nowhere left on `InstanceExperimentalSettings`
 * (one place per setting, per the issue's acceptance criterion). A source
 * check is enough here — `settingsTaxonomy.test.ts` already proves the
 * taxonomy data is correct and exhaustive; this proves the two pages were
 * actually edited to match it.
 */
describe("Developer toggle placement (MON-1632.6)", () => {
  it.each(DEVELOPER_KEYS)('settingKey="%s" renders only on CompanyDeveloperSettings', (key) => {
    expect(developerSource).toContain(`settingKey="${key}"`);
    expect(experimentalSource).not.toContain(`settingKey="${key}"`);
  });

  it("still renders the worktree run execution section only on CompanyDeveloperSettings", () => {
    expect(developerSource).toContain("enableWorktreeRunExecution");
    expect(experimentalSource).not.toContain("enableWorktreeRunExecution");
  });
});
