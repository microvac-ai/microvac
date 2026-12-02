import {
  classifyTrust,
  pluginDisplayName,
  type MicrovacMarketplaceListing,
  type MicrovacMarketplaceSearch,
  type MicrovacMarketplaceSource,
} from "@paperclipai/shared";
import type { FetchLike } from "../install/provenance.js";

/**
 * Reads marketplace listings from npm keyword searches and format 1 indexes
 * (ADR 0011). The Paperclip catalog source is served by the upstream
 * `GET /plugins/examples`; the UI merges it.
 *
 * An index is fetched once per `indexTtlMs` and kept as compact listings
 * only (no raw JSON), so a 7,500-entry index costs a few MB of heap once.
 */

const REGISTRY = "https://registry.npmjs.org";
const FETCH_TIMEOUT_MS = 20_000;
const NPM_PAGE_SIZE = 50;
export const MARKETPLACE_RESULT_LIMIT = 50;

interface CachedIndex {
  at: number;
  listings: Promise<IndexListing[]>;
}

/** A format 1 index entry, reduced to what a listing shows and a search matches. */
export interface IndexListing {
  name: string;
  version: string;
  description: string | null;
  homepage: string | null;
  category: string | null;
  /** Lowercase name + description, for matching. */
  text: string;
}

export interface MarketplaceCatalogOptions {
  fetch: FetchLike;
  now?: () => number;
  indexTtlMs?: number;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** `{ en, zh }` texts of format 1, or a plain string. */
function localized(value: unknown): string | null {
  if (typeof value === "string") return text(value);
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return text(record.en) ?? Object.values(record).map(text).find((entry) => entry !== null) ?? null;
}

/** The latest npm-published version of a format 1 entry, or null. */
function latestNpmVersion(versions: unknown): string | null {
  if (!Array.isArray(versions)) return null;
  let latest: { version: string; at: number } | null = null;
  for (const entry of versions as { version?: unknown; publishTimestamp?: unknown; source?: { type?: unknown } }[]) {
    if (typeof entry?.version !== "string" || entry.source?.type !== "npm") continue;
    const at = typeof entry.publishTimestamp === "number" ? entry.publishTimestamp : 0;
    if (!latest || at >= latest.at) latest = { version: entry.version, at };
  }
  return latest?.version ?? null;
}

/** Compact listings of a format 1 index; entries without an npm version are left out. */
export function parseFormat1Index(body: unknown): IndexListing[] {
  const { format, plugins } = (body ?? {}) as { format?: unknown; plugins?: unknown };
  if (format !== 1 || !Array.isArray(plugins)) throw new Error("not a format 1 plugin index");
  const listings: IndexListing[] = [];
  for (const plugin of plugins as Record<string, unknown>[]) {
    const name = text(plugin?.name);
    const version = latestNpmVersion(plugin?.versions);
    if (!name || !version) continue;
    const description = localized(plugin.description);
    listings.push({
      name,
      version,
      description,
      homepage: text(plugin.homepage),
      category: text((plugin.metadata as { category?: unknown } | undefined)?.category),
      text: `${name} ${description ?? ""}`.toLowerCase(),
    });
  }
  return listings;
}

function listing(source: MicrovacMarketplaceSource, entry: Omit<MicrovacMarketplaceListing, "sourceId" | "packageKind" | "trustLevel" | "displayName">): MicrovacMarketplaceListing {
  return {
    ...entry,
    displayName: pluginDisplayName(entry.name),
    sourceId: source.id,
    packageKind: source.packageKind,
    trustLevel: classifyTrust({ packageName: entry.name, ecosystem: source.ecosystem }),
  };
}

export class MarketplaceCatalog {
  private readonly indexes = new Map<string, CachedIndex>();
  private readonly now: () => number;
  private readonly ttl: number;

  constructor(private readonly options: MarketplaceCatalogOptions) {
    this.now = options.now ?? Date.now;
    this.ttl = options.indexTtlMs ?? 60 * 60 * 1000;
  }

  private async getJson(url: string): Promise<unknown> {
    const response = await this.options.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response.json();
  }

  /** The compact listings of an index, fetched at most once per TTL; a failed fetch is retried on the next call. */
  index(url: string): Promise<IndexListing[]> {
    const cached = this.indexes.get(url);
    if (cached && this.now() - cached.at < this.ttl) return cached.listings;
    const listings = this.getJson(url).then(parseFormat1Index);
    const entry = { at: this.now(), listings };
    this.indexes.set(url, entry);
    listings.catch(() => {
      if (this.indexes.get(url) === entry) this.indexes.delete(url);
    });
    return listings;
  }

  private async searchNpm(source: MicrovacMarketplaceSource, query: string): Promise<MicrovacMarketplaceListing[]> {
    const params = new URLSearchParams({ text: `keywords:${source.keyword}${query ? ` ${query}` : ""}`, size: String(NPM_PAGE_SIZE) });
    const body = (await this.getJson(`${REGISTRY}/-/v1/search?${params}`)) as { objects?: { package?: Record<string, unknown> }[] };
    return (body.objects ?? []).flatMap(({ package: pkg }) => {
      const name = text(pkg?.name);
      const version = text(pkg?.version);
      if (!name || !version) return [];
      const links = (pkg?.links ?? {}) as Record<string, unknown>;
      return [listing(source, { name, version, description: text(pkg?.description), homepage: text(links.homepage) ?? text(links.npm), category: null })];
    });
  }

  private async searchIndex(source: MicrovacMarketplaceSource, query: string): Promise<MicrovacMarketplaceListing[]> {
    const needle = query.toLowerCase();
    const found: MicrovacMarketplaceListing[] = [];
    for (const entry of await this.index(source.url)) {
      if (needle && !entry.text.includes(needle)) continue;
      const { text: _text, ...shown } = entry;
      found.push(listing(source, shown));
      if (found.length === MARKETPLACE_RESULT_LIMIT) break;
    }
    return found;
  }

  /**
   * Listings matching `query` from every enabled source, at most
   * `MARKETPLACE_RESULT_LIMIT` per source. A failing source is reported in
   * `errors`; the others still answer. A package two sources list shows once,
   * from the first source.
   */
  async search(sources: MicrovacMarketplaceSource[], query: string): Promise<MicrovacMarketplaceSearch> {
    const q = query.trim().slice(0, 100);
    const enabled = sources.filter((source) => source.enabled && source.kind !== "paperclip-catalog");
    const results = await Promise.allSettled(
      enabled.map((source) => (source.kind === "npm-keyword" ? this.searchNpm(source, q) : this.searchIndex(source, q))),
    );
    const seen = new Set<string>();
    const listings: MicrovacMarketplaceListing[] = [];
    const errors: MicrovacMarketplaceSearch["errors"] = [];
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        errors.push({ sourceId: enabled[index]!.id, message: result.reason instanceof Error ? result.reason.message : String(result.reason) });
        return;
      }
      for (const entry of result.value) {
        if (seen.has(entry.name)) continue;
        seen.add(entry.name);
        listings.push(entry);
      }
    });
    return { listings, errors };
  }

  /** The registry's `latest` version of `name`, or null when it cannot be read. */
  async latestVersion(name: string): Promise<string | null> {
    try {
      const body = (await this.getJson(`${REGISTRY}/${name.replace("/", "%2F")}/latest`)) as { version?: unknown };
      return text(body.version);
    } catch {
      return null;
    }
  }
}

/** True when exact version `next` comes after `current` (release before prerelease; prereleases compare as text). */
export function isNewerVersion(next: string, current: string): boolean {
  const parse = (version: string) => {
    const [core = "", pre = ""] = version.split("+")[0]!.split(/-(.*)/s);
    return { parts: core.split(".").map((part) => Number.parseInt(part, 10) || 0), pre };
  };
  const a = parse(next);
  const b = parse(current);
  for (let i = 0; i < 3; i += 1) {
    if ((a.parts[i] ?? 0) !== (b.parts[i] ?? 0)) return (a.parts[i] ?? 0) > (b.parts[i] ?? 0);
  }
  if (a.pre === b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  return a.pre.localeCompare(b.pre, "en", { numeric: true }) > 0;
}
