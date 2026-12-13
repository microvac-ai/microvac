import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { APPEARANCE_INTERFACE_KEYS } from "./settingsTaxonomy";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES_DIR = path.resolve(__dirname, "..");

const experimentalSource = readFileSync(
  path.join(PAGES_DIR, "InstanceExperimentalSettings.tsx"),
  "utf8",
);
const appearanceSource = readFileSync(
  path.join(PAGES_DIR, "CompanyAppearanceSettings.tsx"),
  "utf8",
);

/**
 * MON-1632.2: every `APPEARANCE_INTERFACE_KEYS` toggle card must render on
 * `CompanyAppearanceSettings` and nowhere left on `InstanceExperimentalSettings`
 * (one place per setting, per the issue's acceptance criterion). A source
 * check is enough here — `settingsTaxonomy.test.ts` already proves the
 * taxonomy data is correct and exhaustive; this proves the two pages were
 * actually edited to match it.
 */
describe("Appearance > Interface toggle placement (MON-1632.2)", () => {
  it.each(APPEARANCE_INTERFACE_KEYS)('settingKey="%s" renders only on CompanyAppearanceSettings', (key) => {
    expect(appearanceSource).toContain(`settingKey="${key}"`);
    expect(experimentalSource).not.toContain(`settingKey="${key}"`);
  });

  it("still renders the workspace choice (ClassicWorkspaceSetting) only on Appearance", () => {
    expect(appearanceSource).toContain("<ClassicWorkspaceSetting");
    expect(experimentalSource).not.toContain("ClassicWorkspaceSetting");
  });
});
