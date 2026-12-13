import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONNECTIONS_KEYS } from "./settingsTaxonomy";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES_DIR = path.resolve(__dirname, "..");

const experimentalSource = readFileSync(
  path.join(PAGES_DIR, "InstanceExperimentalSettings.tsx"),
  "utf8",
);
const connectionsSource = readFileSync(
  path.join(PAGES_DIR, "CompanyConnections.tsx"),
  "utf8",
);

/**
 * MON-1632.4: every `CONNECTIONS_KEYS` toggle card must render on
 * `CompanyConnections` and nowhere left on `InstanceExperimentalSettings`
 * (one place per setting, per the issue's acceptance criterion). A source
 * check is enough here — `settingsTaxonomy.test.ts` already proves the
 * taxonomy data is correct and exhaustive; this proves the two pages were
 * actually edited to match it.
 */
describe("Connections > Connectors toggle placement (MON-1632.4)", () => {
  it.each(CONNECTIONS_KEYS)('settingKey="%s" renders only on CompanyConnections', (key) => {
    expect(connectionsSource).toContain(`settingKey="${key}"`);
    expect(experimentalSource).not.toContain(`settingKey="${key}"`);
  });
});
