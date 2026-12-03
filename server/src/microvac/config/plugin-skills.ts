import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { MicrovacPluginSettings } from "@paperclipai/shared";

/**
 * A plugin's short skill (ADR 0013): a Markdown file its `package.json`
 * names under `microvac.skill`, returned by `describe` with the plugin's keys.
 */

/** Skills longer than this are cut: they are hints, not manuals. */
export const MAX_PLUGIN_SKILL_CHARS = 8000;

const fromServer = createRequire(new URL("../../../package.json", import.meta.url));

function packageDir(configDir: string, plugin: Pick<MicrovacPluginSettings, "name" | "source">): string | null {
  if (plugin.source === "builtin") return null;
  const installed = path.join(configDir, "node_modules", ...plugin.name.split("/"));
  if (plugin.source === "npm") return installed;
  try {
    return path.dirname(fromServer.resolve(`${plugin.name}/package.json`));
  } catch {
    return null;
  }
}

/** The plugin's skill, or null when it ships none (or it cannot be read). */
export function readPluginSkill(configDir: string, plugin: Pick<MicrovacPluginSettings, "name" | "source">): string | null {
  const dir = packageDir(configDir, plugin);
  if (!dir) return null;
  try {
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { microvac?: { skill?: unknown } };
    const file = pkg.microvac?.skill;
    if (typeof file !== "string" || file.length === 0) return null;
    const resolved = path.resolve(dir, file);
    // The skill must stay inside the package.
    if (resolved !== dir && !resolved.startsWith(dir + path.sep)) return null;
    const text = readFileSync(resolved, "utf8").trim();
    return text.length > MAX_PLUGIN_SKILL_CHARS ? `${text.slice(0, MAX_PLUGIN_SKILL_CHARS)}\n…` : text || null;
  } catch {
    return null;
  }
}
