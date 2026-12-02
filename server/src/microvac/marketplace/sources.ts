import { z } from "zod";
import {
  DEFAULT_MICROVAC_MARKETPLACE_SOURCES,
  MICROVAC_MARKETPLACE_PLUGIN_NAME,
  MICROVAC_MARKETPLACE_SOURCE_KINDS,
  MICROVAC_PACKAGE_KINDS,
  type MicrovacMarketplaceSource,
} from "@paperclipai/shared";
import type { PluginSettings } from "../settings/plugin-settings.js";

/**
 * Marketplace sources (ADR 0011) live in `microvac.yml`, as the config of the
 * built-in `cordis:microvac/marketplace` entry, so the file stays the single
 * place an operator reviews. Without that entry the defaults apply; saving
 * the list from the UI adds it.
 */
export const MARKETPLACE_ENTRY_NAME = `cordis:${MICROVAC_MARKETPLACE_PLUGIN_NAME}`;

const NPM_KEYWORD_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const marketplaceSourceSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    kind: z.enum(MICROVAC_MARKETPLACE_SOURCE_KINDS),
    label: z.string().trim().min(1).max(80),
    keyword: z.string().max(64).default(""),
    url: z.string().max(2048).default(""),
    ecosystem: z.enum(["microvac", "dsh", "paperclip", "custom"]),
    packageKind: z.enum(MICROVAC_PACKAGE_KINDS),
    enabled: z.boolean(),
  })
  .strict()
  .superRefine((source, ctx) => {
    if (source.kind === "npm-keyword" && !NPM_KEYWORD_PATTERN.test(source.keyword)) {
      ctx.addIssue({ code: "custom", path: ["keyword"], message: "An npm keyword is lowercase letters, digits, dots, dashes or underscores" });
    }
    if (source.kind === "index") {
      let url: URL | null = null;
      try {
        url = new URL(source.url);
      } catch {
        // reported below
      }
      if (url?.protocol !== "https:") ctx.addIssue({ code: "custom", path: ["url"], message: "An index URL must be an https:// URL" });
    }
  });

export const marketplaceSourcesSchema = z
  .array(marketplaceSourceSchema)
  .max(32)
  .superRefine((sources, ctx) => {
    const ids = new Set<string>();
    for (const [index, source] of sources.entries()) {
      if (ids.has(source.id)) ctx.addIssue({ code: "custom", path: [index, "id"], message: `Two sources use the id ${source.id}` });
      ids.add(source.id);
    }
  });

/** The entry holding the sources, or null when `microvac.yml` has none. */
function marketplaceEntryId(settings: PluginSettings): string | null {
  return settings.list().find((plugin) => plugin.name === MARKETPLACE_ENTRY_NAME)?.id ?? null;
}

/**
 * The sources `microvac.yml` lists, or the defaults. A hand-edited list the
 * schema rejects falls back to the defaults rather than an empty marketplace.
 */
export function readMarketplaceSources(settings: PluginSettings | null): MicrovacMarketplaceSource[] {
  const id = settings ? marketplaceEntryId(settings) : null;
  if (!settings || !id) return DEFAULT_MICROVAC_MARKETPLACE_SOURCES;
  const parsed = marketplaceSourcesSchema.safeParse(settings.runtimeConfig(id).sources);
  return parsed.success ? parsed.data : DEFAULT_MICROVAC_MARKETPLACE_SOURCES;
}

/** Writes the list to `microvac.yml`, adding the marketplace entry if the file has none. */
export async function saveMarketplaceSources(settings: PluginSettings, sources: MicrovacMarketplaceSource[]): Promise<MicrovacMarketplaceSource[]> {
  const id = marketplaceEntryId(settings) ?? (await settings.add(MARKETPLACE_ENTRY_NAME)).id;
  await settings.update(id, { sources });
  return sources;
}

/**
 * The Cordis plugin behind `cordis:microvac/marketplace`. It runs nothing:
 * its entry only carries the source list, which the marketplace routes read.
 */
export function marketplacePlugin() {
  return {
    name: MICROVAC_MARKETPLACE_PLUGIN_NAME,
    apply() {},
  };
}
