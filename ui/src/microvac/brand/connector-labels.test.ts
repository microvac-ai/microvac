import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONNECTOR_LABEL_FILES,
  KEPT_PLUGINS_TEXTS,
  PLUGIN_SETTINGS_LABEL_FILES,
  isConnectorsLabelText,
  relabelConnectors,
  uiSourcePath,
} from "./connector-labels";
import { findUserFacingText } from "./rebrand-source";

const SRC_DIR = path.resolve(import.meta.dirname, "../..");
const listed = CONNECTOR_LABEL_FILES[0]!;

function stripQuotes(text: string): string {
  return text.trim().replace(/^["'`]|["'`]$/g, "");
}

describe("relabelConnectors", () => {
  it("renames the connector catalog label in listed modules", () => {
    const code = [
      `const crumbs = [{ label: "Plugins", href: "/apps" }];`,
      `const el = <p>Plugins</p>;`,
      `const multi = <p>`,
      `  Plugins`,
      `</p>;`,
      `const back = <Button>Back to Plugins</Button>;`,
    ].join("\n");
    expect(relabelConnectors(code, listed)).toBe(
      [
        `const crumbs = [{ label: "Connectors", href: "/apps" }];`,
        `const el = <p>Connectors</p>;`,
        `const multi = <p>`,
        `  Connectors`,
        `</p>;`,
        `const back = <Button>Back to Connectors</Button>;`,
      ].join("\n"),
    );
  });

  it("keeps sentences, identifiers and comparisons", () => {
    const code = [
      `const a = "Enable it in Plugins.";`,
      `const b = "System plugins";`,
      `// Plugins`,
      `const same = label === "Plugins";`,
      `import { PluginsHeader } from "./PluginsHeader";`,
    ].join("\n");
    expect(relabelConnectors(code, listed)).toBe(code);
  });

  it("leaves modules outside the list untouched", () => {
    const code = `const el = <p>Plugins</p>;`;
    expect(relabelConnectors(code, "pages/PluginManager.tsx")).toBe(code);
    expect(relabelConnectors(code, "microvac/settings/CordisPluginSettings.tsx")).toBe(code);
  });

  it("computes module paths relative to the UI source", () => {
    expect(uiSourcePath("/repo/ui/src", "/repo/ui/src/pages/apps/Browse.tsx")).toBe("pages/apps/Browse.tsx");
    expect(uiSourcePath("/repo/ui/src", "/repo/packages/x.ts")).toBeNull();
  });
});

describe("upstream connector catalog labels", { timeout: 30_000 }, () => {
  const files = globSync("**/*.{ts,tsx}", { cwd: SRC_DIR })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !/\.(test|spec)\.[^.]+$/.test(file) && !file.startsWith("microvac/") && !file.includes("/microvac/"))
    .sort();

  const occurrences = new Map<string, string[]>();
  for (const file of files) {
    const code = readFileSync(path.join(SRC_DIR, file), "utf8");
    if (!code.includes("Plugins")) continue;
    const texts = findUserFacingText(code, file, /\bPlugins\b/);
    if (texts.length > 0) occurrences.set(file, texts);
  }

  it("lists every upstream module that labels the connector catalog \"Plugins\"", () => {
    const unexpected: string[] = [];
    for (const [file, texts] of occurrences) {
      for (const text of texts) {
        if (KEPT_PLUGINS_TEXTS.includes(stripQuotes(text))) continue;
        if (isConnectorsLabelText(text) && CONNECTOR_LABEL_FILES.includes(file)) continue;
        if (stripQuotes(text) === "Plugins" && PLUGIN_SETTINGS_LABEL_FILES.includes(file)) continue;
        unexpected.push(`${file}: ${text.trim()}`);
      }
    }
    // A new entry here means upstream added a "Plugins" label: add the module to
    // CONNECTOR_LABEL_FILES (connector catalog), or to KEPT_PLUGINS_TEXTS or
    // PLUGIN_SETTINGS_LABEL_FILES when it names the plugin settings page.
    expect(unexpected).toEqual([]);
  });

  it("has no stale entry in the module lists", () => {
    const stale = [...CONNECTOR_LABEL_FILES, ...PLUGIN_SETTINGS_LABEL_FILES].filter(
      (file) => !(occurrences.get(file) ?? []).some((text) => isConnectorsLabelText(text)),
    );
    expect(stale).toEqual([]);
  });

  it("leaves no connector catalog \"Plugins\" label after the build rewrite", () => {
    for (const file of CONNECTOR_LABEL_FILES) {
      const code = relabelConnectors(readFileSync(path.join(SRC_DIR, file), "utf8"), file);
      const left = findUserFacingText(code, file, /\bPlugins\b/).filter(
        (text) => !KEPT_PLUGINS_TEXTS.includes(stripQuotes(text)),
      );
      expect({ file, left }).toEqual({ file, left: [] });
    }
  }, 30_000);
});
