import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONNECTIONS_KEYS, DEVELOPER_KEYS, EXPERIMENTAL_KEYS, FEATURES_KEYS } from "./settingsTaxonomy";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES_DIR = path.resolve(__dirname, "..");

const experimentalSource = readFileSync(
  path.join(PAGES_DIR, "InstanceExperimentalSettings.tsx"),
  "utf8",
);
const connectionsSource = readFileSync(path.join(PAGES_DIR, "CompanyConnections.tsx"), "utf8");
const featuresSource = readFileSync(path.join(PAGES_DIR, "CompanyFeaturesSettings.tsx"), "utf8");
const developerSource = readFileSync(path.join(PAGES_DIR, "CompanyDeveloperSettings.tsx"), "utf8");

/**
 * MON-1632.7: `InstanceExperimentalSettings` renders only the five keys the
 * taxonomy still places on Experimental, and none of the keys MON-1632.4/.5/.6
 * moved to Connections/Features/Developer. A source check mirrors the other
 * *Placement.test.ts files proving the opposite direction.
 */
describe("Experimental toggle placement (MON-1632.7)", () => {
  it.each(EXPERIMENTAL_KEYS)('settingKey="%s" still renders on InstanceExperimentalSettings', (key) => {
    expect(experimentalSource).toContain(`settingKey="${key}"`);
  });

  it.each([...CONNECTIONS_KEYS, ...FEATURES_KEYS, ...DEVELOPER_KEYS])(
    'settingKey="%s" no longer renders on InstanceExperimentalSettings',
    (key) => {
      expect(experimentalSource).not.toContain(`settingKey="${key}"`);
    },
  );

  it("moved keys render on exactly the page their destination owns", () => {
    for (const key of CONNECTIONS_KEYS) {
      expect(connectionsSource).toContain(`settingKey="${key}"`);
    }
    for (const key of FEATURES_KEYS) {
      expect(featuresSource).toContain(`settingKey="${key}"`);
    }
    for (const key of DEVELOPER_KEYS) {
      expect(developerSource).toContain(`settingKey="${key}"`);
    }
  });
});
