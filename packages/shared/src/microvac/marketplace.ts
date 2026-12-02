import type { MicrovacPluginEcosystem, MicrovacTrustLevel } from "./trust.js";

/**
 * Settings > Plugins > Marketplace (ADR 0011): listings read from sources
 * the instance admin edits. A source is an npm keyword search, the Paperclip
 * catalog shipped in the build, or an index in the DSH "format 1" layout.
 * The sources live in `microvac.yml`, as the config of the built-in
 * `cordis:microvac/marketplace` entry.
 */

export const MICROVAC_MARKETPLACE_PLUGIN_NAME = "microvac/marketplace";

export const MICROVAC_MARKETPLACE_SOURCE_KINDS = ["npm-keyword", "paperclip-catalog", "index"] as const;
export type MicrovacMarketplaceSourceKind = (typeof MICROVAC_MARKETPLACE_SOURCE_KINDS)[number];

/**
 * What installing a listing creates: a Microvac plugin (an entry of
 * `microvac.yml`), an isolated Paperclip plugin, or a Paperclip adapter. The
 * user only sees the trust level, never this.
 */
export const MICROVAC_PACKAGE_KINDS = ["microvac", "isolated", "adapter"] as const;
export type MicrovacPackageKind = (typeof MICROVAC_PACKAGE_KINDS)[number];

export interface MicrovacMarketplaceSource {
  id: string;
  kind: MicrovacMarketplaceSourceKind;
  label: string;
  /** `npm-keyword`: the npm keyword the packages carry. */
  keyword: string;
  /** `index`: URL of a format 1 index. */
  url: string;
  /** The ecosystem whose community level its packages get. */
  ecosystem: MicrovacPluginEcosystem;
  packageKind: MicrovacPackageKind;
  enabled: boolean;
}

export const MICROVAC_DSH_INDEX_URL = "https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json";

/** Active on a new instance (ADR 0011). */
export const DEFAULT_MICROVAC_MARKETPLACE_SOURCES: MicrovacMarketplaceSource[] = [
  { id: "npm-microvac-plugin", kind: "npm-keyword", label: "npm: microvac-plugin", keyword: "microvac-plugin", url: "", ecosystem: "microvac", packageKind: "microvac", enabled: true },
  { id: "paperclip-catalog", kind: "paperclip-catalog", label: "Paperclip catalog", keyword: "", url: "", ecosystem: "paperclip", packageKind: "isolated", enabled: true },
  { id: "npm-paperclip-plugin", kind: "npm-keyword", label: "npm: paperclip-plugin", keyword: "paperclip-plugin", url: "", ecosystem: "paperclip", packageKind: "isolated", enabled: true },
  { id: "npm-paperclip-adapter", kind: "npm-keyword", label: "npm: paperclip-adapter", keyword: "paperclip-adapter", url: "", ecosystem: "paperclip", packageKind: "adapter", enabled: true },
  { id: "dsh-index", kind: "index", label: "DSH plugin index", keyword: "", url: MICROVAC_DSH_INDEX_URL, ecosystem: "dsh", packageKind: "microvac", enabled: true },
];

export interface MicrovacMarketplaceListing {
  name: string;
  displayName: string;
  description: string | null;
  /** Latest version the source lists. */
  version: string;
  sourceId: string;
  packageKind: MicrovacPackageKind;
  trustLevel: MicrovacTrustLevel;
  homepage: string | null;
  category: string | null;
  /** Paperclip catalog: the bundled path to install from. */
  localPath?: string;
  /** DSH listings only: whether Microvac provides what the package asks for. */
  compatibility?: MicrovacCompatibility;
  /** Incompatible DSH listings: the client injections and `@deepseek-ai/*` peers Microvac lacks. */
  missingServices?: string[];
}

/**
 * Compatibility of a DSH package (ADR 0011): `unknown` until the background
 * crawl has read the package's manifest at that version.
 */
export const MICROVAC_COMPATIBILITIES = ["compatible", "incompatible", "unknown"] as const;
export type MicrovacCompatibility = (typeof MICROVAC_COMPATIBILITIES)[number];

export interface MicrovacMarketplaceSearch {
  listings: MicrovacMarketplaceListing[];
  /** Sources that could not be read, and why; the others still answer. */
  errors: { sourceId: string; message: string }[];
  /** Matching DSH listings left out as incompatible (none when the search asked for them). */
  hiddenIncompatible: number;
}

/** `GET /microvac/marketplace/updates`: newer registry versions of the installed npm Microvac plugins, by entry id. */
export type MicrovacPluginUpdates = Record<string, string>;
