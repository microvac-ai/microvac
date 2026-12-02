import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { MicrovacCompatibility, MicrovacMarketplaceSource } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import type { FetchLike } from "../install/provenance.js";
import { sharedMarketplaceCatalog, type IndexListing } from "./catalog.js";

/**
 * Compatibility of DSH packages (ADR 0011). The DSH index lists names and
 * versions only, so a background crawl reads each package's manifest at its
 * listed version, compares what it asks for with what Microvac provides, and
 * keeps the verdict per name@version in the data dir. A marketplace search
 * starts a pass (at most one per interval), so an idle server never reaches
 * the registry. A pass only reads the versions the cache lacks; one request
 * at a time, with a pause in between.
 */

const REGISTRY = "https://registry.npmjs.org";
const FETCH_TIMEOUT_MS = 20_000;
const CACHE_FORMAT = 1;

export const COMPATIBILITY_CACHE_FILENAME = "marketplace-compatibility.json";

/**
 * The DSH packages a Microvac page or server runs, which a DSH plugin may
 * inject or list as a peer: the Cordis kernel and its loader, schemastery,
 * and the client plugins every page boots (`BUILTIN_CLIENT_PLUGINS`).
 */
export const MICROVAC_PROVIDED_DSH_SERVICES: readonly string[] = [
  "@deepseek-ai/cordis",
  "@deepseek-ai/cordis-plugin-include",
  "@deepseek-ai/cordis-plugin-loader",
  "@deepseek-ai/schemastery",
  "@deepseek-ai/dsh-client-modules",
  "@deepseek-ai/dsh-client-ui-slots",
  "@deepseek-ai/dsh-client-ui-renderer",
];

const PROVIDED = new Set(MICROVAC_PROVIDED_DSH_SERVICES);

export interface CompatibilityResult {
  compatibility: MicrovacCompatibility;
  /** What Microvac lacks, sorted; empty unless incompatible. */
  missing: string[];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Services a `dsh.client.inject` requires: every name of the array form, the non-optional keys of the object form. */
function requiredInjections(inject: unknown): string[] {
  if (Array.isArray(inject)) return inject.filter((name): name is string => typeof name === "string");
  return Object.entries(record(inject))
    .filter(([, options]) => record(options).required !== false)
    .map(([name]) => name);
}

/**
 * Whether Microvac provides what a package manifest asks for: its client
 * injections and its required `@deepseek-ai/*` peers. Other peers (react…)
 * are not services and are not compared.
 */
export function checkCompatibility(manifest: unknown): CompatibilityResult {
  const pkg = record(manifest);
  const optional = record(pkg.peerDependenciesMeta);
  const asked = [
    ...requiredInjections(record(record(pkg.dsh).client).inject),
    ...Object.keys(record(pkg.peerDependencies)).filter(
      (name) => name.startsWith("@deepseek-ai/") && record(optional[name]).optional !== true,
    ),
  ];
  const missing = [...new Set(asked.filter((name) => !PROVIDED.has(name)))].sort();
  return { compatibility: missing.length ? "incompatible" : "compatible", missing };
}

const UNKNOWN: CompatibilityResult = { compatibility: "unknown", missing: [] };

/**
 * Verdicts by name@version, persisted as one small JSON file (a missing list
 * per key; an empty list is compatible). About 7,500 keys for the DSH index.
 */
export class CompatibilityCache {
  private entries = new Map<string, string[]>();

  constructor(private readonly file: string) {}

  get size() {
    return this.entries.size;
  }

  has(name: string, version: string) {
    return this.entries.has(`${name}@${version}`);
  }

  get(name: string, version: string): CompatibilityResult {
    const missing = this.entries.get(`${name}@${version}`);
    if (!missing) return UNKNOWN;
    return { compatibility: missing.length ? "incompatible" : "compatible", missing: [...missing] };
  }

  set(name: string, version: string, result: CompatibilityResult) {
    if (result.compatibility === "unknown") return;
    this.entries.set(`${name}@${version}`, result.missing);
  }

  /** Drops the keys not in `keep` (versions the index no longer lists); returns how many went. */
  prune(keep: ReadonlySet<string>): number {
    let dropped = 0;
    for (const key of this.entries.keys()) {
      if (keep.has(key)) continue;
      this.entries.delete(key);
      dropped += 1;
    }
    return dropped;
  }

  /** Reads the file; a missing or unreadable one starts an empty cache. */
  async load() {
    try {
      const body = JSON.parse(await readFile(this.file, "utf8")) as { format?: unknown; entries?: unknown };
      if (body.format !== CACHE_FORMAT) return;
      for (const [key, missing] of Object.entries(record(body.entries))) {
        if (Array.isArray(missing) && missing.every((name) => typeof name === "string")) this.entries.set(key, missing);
      }
    } catch {
      this.entries.clear();
    }
  }

  /** Writes the file through a temporary one, so a crash never leaves half a cache. */
  async save() {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, JSON.stringify({ format: CACHE_FORMAT, entries: Object.fromEntries(this.entries) }));
    await rename(temporary, this.file);
  }
}

export interface CompatibilityCrawlerOptions {
  fetch: FetchLike;
  /** Compact listings of an index (the marketplace catalog's, so the index is held once). */
  index: (url: string) => Promise<IndexListing[]>;
  /** The marketplace sources, read at every pass. */
  sources: () => MicrovacMarketplaceSource[];
  cache: CompatibilityCache;
  /** Pause after each registry request. */
  delayMs?: number;
  /** Least time between the starts of two passes asked by `refresh`. */
  intervalMs?: number;
  now?: () => number;
  /** Save the cache every that many checked packages. */
  saveEvery?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

async function abortableSleep(ms: number, signal: AbortSignal) {
  await delay(ms, undefined, { signal }).catch(() => {});
}

export class CompatibilityCrawler {
  private readonly controller = new AbortController();
  private pass: Promise<void> | undefined;
  private lastStart: number | undefined;

  constructor(private readonly options: CompatibilityCrawlerOptions) {}

  private get stopped() {
    return this.controller.signal.aborted;
  }

  private async read(name: string, version: string): Promise<CompatibilityResult> {
    const url = `${REGISTRY}/${name.replace("/", "%2F")}/${encodeURIComponent(version)}`;
    const response = await this.options.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return checkCompatibility(await response.json());
  }

  /** One pass over the enabled DSH index sources; a pass already running is joined. */
  runPass(): Promise<void> {
    this.pass ??= this.crawl().finally(() => {
      this.pass = undefined;
    });
    return this.pass;
  }

  private async crawl() {
    const { cache } = this.options;
    const sleep = this.options.sleep ?? abortableSleep;
    const saveEvery = this.options.saveEvery ?? 100;
    const sources = this.options.sources().filter((source) => source.enabled && source.kind === "index" && source.ecosystem === "dsh");
    const listed = new Set<string>();
    let complete = true;
    let checked = 0;
    for (const source of sources) {
      let listings: IndexListing[];
      try {
        listings = await this.options.index(source.url);
      } catch (error) {
        complete = false;
        logger.warn({ err: error, sourceId: source.id }, "microvac marketplace: compatibility crawl could not read the index");
        continue;
      }
      for (const { name, version } of listings) {
        if (this.stopped) break;
        listed.add(`${name}@${version}`);
        if (cache.has(name, version)) continue;
        try {
          cache.set(name, version, await this.read(name, version));
          checked += 1;
          if (checked % saveEvery === 0) await cache.save();
        } catch {
          // Left unknown; the next pass retries it.
        }
        await sleep(this.options.delayMs ?? 400, this.controller.signal);
      }
    }
    if (this.stopped) complete = false;
    const dropped = complete ? cache.prune(listed) : 0;
    if (checked > 0 || dropped > 0) await cache.save();
  }

  /**
   * Starts a pass in the background unless one runs or the last one began
   * less than an interval ago. Called by a marketplace search, so an idle
   * server never reaches the registry.
   */
  refresh() {
    if (this.stopped || this.pass) return;
    const now = (this.options.now ?? Date.now)();
    if (this.lastStart !== undefined && now - this.lastStart < (this.options.intervalMs ?? 6 * 60 * 60 * 1000)) return;
    this.lastStart = now;
    void this.runPass().catch((error: unknown) => logger.warn({ err: error }, "microvac marketplace: compatibility crawl failed"));
  }

  stop() {
    this.controller.abort();
  }
}

/** What the marketplace routes see of the crawl. */
export interface MarketplaceCompatibility {
  get(name: string, version: string): CompatibilityResult;
  /** Asks for a pass (see `CompatibilityCrawler.refresh`). */
  refresh(): void;
}

let active: MarketplaceCompatibility | null = null;

/** The running server's crawl, or null when it does not crawl. */
export function activeCompatibility(): MarketplaceCompatibility | null {
  return active;
}

/**
 * Sets up the crawl of the running server, its cache next to `microvac.yml`.
 * Nothing is fetched until a marketplace search asks for a pass.
 * `MICROVAC_MARKETPLACE_CRAWL=off` turns it off (listings then stay
 * "compatibility unknown"). Returns the dispose of the kernel effect.
 */
export function mountMarketplaceCompatibility(configDir: string, sources: () => MicrovacMarketplaceSource[]) {
  if (process.env.MICROVAC_MARKETPLACE_CRAWL === "off") return () => {};
  const cache = new CompatibilityCache(path.join(configDir, COMPATIBILITY_CACHE_FILENAME));
  const catalog = sharedMarketplaceCatalog();
  const crawler = new CompatibilityCrawler({ fetch: (url, init) => fetch(url, init), index: (url) => catalog.index(url), sources, cache });
  const loaded = cache.load();
  const handle: MarketplaceCompatibility = {
    get: (name, version) => cache.get(name, version),
    refresh: () => void loaded.then(() => crawler.refresh()),
  };
  active = handle;
  return () => {
    crawler.stop();
    if (active === handle) active = null;
  };
}
