import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MICROVAC_MARKETPLACE_SOURCES, type MicrovacMarketplaceSource } from "@paperclipai/shared";
import type { FetchLike } from "../install/provenance.js";
import { BUILTIN_CLIENT_PLUGINS } from "../kernel/start.js";
import type { IndexListing } from "./catalog.js";
import {
  checkCompatibility,
  CompatibilityCache,
  CompatibilityCrawler,
  MICROVAC_PROVIDED_DSH_SERVICES,
} from "./compatibility.js";

const dshIndex = DEFAULT_MICROVAC_MARKETPLACE_SOURCES.find((source) => source.id === "dsh-index")!;

const entry = (name: string, version: string): IndexListing => ({ name, version, description: null, homepage: null, category: null, text: name });

describe("checkCompatibility", () => {
  it("is compatible when every client injection and @deepseek-ai peer is provided", () => {
    expect(
      checkCompatibility({
        dsh: { client: { inject: ["@deepseek-ai/dsh-client-ui-slots"] } },
        peerDependencies: { react: "^18", "@deepseek-ai/cordis": "^4", "@deepseek-ai/schemastery": ">=3" },
      }),
    ).toEqual({ compatibility: "compatible", missing: [] });
  });

  it("lists what Microvac lacks, from the injections and the required @deepseek-ai peers", () => {
    expect(
      checkCompatibility({
        dsh: { client: { inject: ["@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-client-ui-slots"] } },
        peerDependencies: { "@deepseek-ai/dsh-llm": "^0.2", "@deepseek-ai/dsh-client-connection": "^0.2", "@deepseek-ai/dsh-session": "^0.2" },
        peerDependenciesMeta: { "@deepseek-ai/dsh-session": { optional: true } },
      }),
    ).toEqual({ compatibility: "incompatible", missing: ["@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-llm"] });
  });

  it("reads an object inject, skipping the optional services", () => {
    expect(
      checkCompatibility({ dsh: { client: { inject: { "@deepseek-ai/dsh-client-locale": { required: true }, "@deepseek-ai/dsh-client-store": { required: false } } } } }),
    ).toEqual({ compatibility: "incompatible", missing: ["@deepseek-ai/dsh-client-locale"] });
  });

  it("asks nothing of a package without a dsh field", () => {
    expect(checkCompatibility({ name: "plain" })).toEqual({ compatibility: "compatible", missing: [] });
  });

  it("provides the client plugins every page boots", () => {
    for (const name of BUILTIN_CLIENT_PLUGINS) expect(MICROVAC_PROVIDED_DSH_SERVICES).toContain(name);
  });
});

describe("CompatibilityCache", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-compat-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("answers unknown for an unchecked name@version, and survives a restart", async () => {
    const file = path.join(dir, "compat.json");
    const cache = new CompatibilityCache(file);
    await cache.load();
    expect(cache.get("a", "1.0.0")).toEqual({ compatibility: "unknown", missing: [] });
    cache.set("a", "1.0.0", { compatibility: "incompatible", missing: ["@deepseek-ai/dsh-llm"] });
    cache.set("b", "2.0.0", { compatibility: "compatible", missing: [] });
    await cache.save();

    const reloaded = new CompatibilityCache(file);
    await reloaded.load();
    expect(reloaded.get("a", "1.0.0")).toEqual({ compatibility: "incompatible", missing: ["@deepseek-ai/dsh-llm"] });
    expect(reloaded.get("b", "2.0.0").compatibility).toBe("compatible");
    expect(reloaded.get("a", "1.1.0").compatibility).toBe("unknown");
  });

  it("starts empty from a missing or unreadable file", async () => {
    const file = path.join(dir, "compat.json");
    await writeFile(file, "{not json");
    const cache = new CompatibilityCache(file);
    await cache.load();
    expect(cache.size).toBe(0);
  });

  it("keeps only the given name@versions when pruned", async () => {
    const cache = new CompatibilityCache(path.join(dir, "compat.json"));
    cache.set("a", "1.0.0", { compatibility: "compatible", missing: [] });
    cache.set("a", "0.9.0", { compatibility: "compatible", missing: [] });
    cache.prune(new Set(["a@1.0.0"]));
    expect(cache.size).toBe(1);
    expect(cache.get("a", "0.9.0").compatibility).toBe("unknown");
  });
});

describe("CompatibilityCrawler", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-crawl-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function setup(
    listings: IndexListing[],
    manifests: Record<string, unknown>,
    sources: MicrovacMarketplaceSource[] = [dshIndex],
    timing: { startDelayMs?: number; intervalMs?: number } = {},
  ) {
    const calls: string[] = [];
    const fetchImpl: FetchLike = vi.fn(async (url: string) => {
      calls.push(url);
      const body = manifests[url];
      if (body instanceof Error) throw body;
      if (!body) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => body };
    });
    const sleep = vi.fn(async (_ms: number, _signal: AbortSignal) => {});
    const index = vi.fn(async () => listings);
    const cache = new CompatibilityCache(path.join(dir, "compat.json"));
    const crawler = new CompatibilityCrawler({ fetch: fetchImpl, index, sources: () => sources, cache, delayMs: 250, sleep, ...timing });
    return { crawler, cache, calls, sleep, index };
  }

  it("reads each unchecked package at its listed version, one request at a time with a pause in between", async () => {
    const { crawler, cache, calls, sleep } = setup([entry("dsh-pet", "0.4.9"), entry("@scope/x", "1.0.0")], {
      "https://registry.npmjs.org/dsh-pet/0.4.9": { dsh: { client: { inject: ["@deepseek-ai/dsh-client-connection"] } } },
      "https://registry.npmjs.org/@scope%2Fx/1.0.0": { dsh: { client: { inject: [] } } },
    });
    await crawler.runPass();
    expect(calls).toEqual(["https://registry.npmjs.org/dsh-pet/0.4.9", "https://registry.npmjs.org/@scope%2Fx/1.0.0"]);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(250, expect.anything());
    expect(cache.get("dsh-pet", "0.4.9")).toEqual({ compatibility: "incompatible", missing: ["@deepseek-ai/dsh-client-connection"] });
    expect(cache.get("@scope/x", "1.0.0").compatibility).toBe("compatible");
  });

  it("only reads new or updated versions on the next pass, and writes the cache to disk", async () => {
    const listings = [entry("a", "1.0.0"), entry("b", "1.0.0")];
    const { crawler, calls, cache } = setup(listings, {
      "https://registry.npmjs.org/a/1.0.0": {},
      "https://registry.npmjs.org/b/1.0.0": {},
      "https://registry.npmjs.org/b/1.1.0": { peerDependencies: { "@deepseek-ai/dsh-llm": "^0.2" } },
    });
    await crawler.runPass();
    listings[1] = entry("b", "1.1.0");
    calls.length = 0;
    await crawler.runPass();
    expect(calls).toEqual(["https://registry.npmjs.org/b/1.1.0"]);
    expect(cache.get("b", "1.0.0").compatibility).toBe("unknown");
    const saved = JSON.parse(await readFile(path.join(dir, "compat.json"), "utf8"));
    expect(Object.keys(saved.entries).sort()).toEqual(["a@1.0.0", "b@1.1.0"]);
  });

  it("leaves a package it could not read unknown, and retries it on the next pass", async () => {
    const { crawler, cache, calls } = setup([entry("a", "1.0.0"), entry("b", "1.0.0")], {
      "https://registry.npmjs.org/a/1.0.0": new Error("socket hang up"),
      "https://registry.npmjs.org/b/1.0.0": {},
    });
    await crawler.runPass();
    expect(cache.get("a", "1.0.0").compatibility).toBe("unknown");
    expect(cache.get("b", "1.0.0").compatibility).toBe("compatible");
    calls.length = 0;
    await crawler.runPass();
    expect(calls).toEqual(["https://registry.npmjs.org/a/1.0.0"]);
  });

  it("crawls only the enabled DSH sources", async () => {
    const other: MicrovacMarketplaceSource = { ...dshIndex, id: "custom-index", ecosystem: "custom" };
    const { crawler, index } = setup([], {}, [{ ...dshIndex, enabled: false }, other]);
    await crawler.runPass();
    expect(index).not.toHaveBeenCalled();
  });

  it("stops between two requests once stopped", async () => {
    const { crawler, calls, sleep } = setup([entry("a", "1.0.0"), entry("b", "1.0.0")], {
      "https://registry.npmjs.org/a/1.0.0": {},
      "https://registry.npmjs.org/b/1.0.0": {},
    });
    sleep.mockImplementationOnce(async () => {
      crawler.stop();
    });
    await crawler.runPass();
    expect(calls).toEqual(["https://registry.npmjs.org/a/1.0.0"]);
  });

  it("runs a pass after the start delay, then again every interval, until stopped", async () => {
    vi.useFakeTimers();
    try {
      const { crawler: running, index } = setup([], {}, [dshIndex], { startDelayMs: 1_000, intervalMs: 10_000 });
      running.start();
      await vi.advanceTimersByTimeAsync(999);
      expect(index).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(index).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(index).toHaveBeenCalledTimes(2);
      running.stop();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(index).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
