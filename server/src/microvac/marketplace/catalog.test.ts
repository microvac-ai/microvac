import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MICROVAC_MARKETPLACE_SOURCES, type MicrovacMarketplaceSource } from "@paperclipai/shared";
import type { FetchLike } from "../install/provenance.js";
import { isNewerVersion, MarketplaceCatalog, parseFormat1Index } from "./catalog.js";

const source = (id: string) => DEFAULT_MICROVAC_MARKETPLACE_SOURCES.find((entry) => entry.id === id)!;

const index = {
  format: 1,
  plugins: [
    {
      name: "dsh-plan-note",
      description: { en: "Inline annotations for plan review", zh: "计划评审" },
      homepage: "https://awesome-dsh-plugin.com/p/dsh-plan-note/",
      metadata: { category: "workflow" },
      versions: [
        { version: "0.1.2", publishTimestamp: 20, source: { type: "npm" } },
        { version: "0.1.1", publishTimestamp: 10, source: { type: "npm" } },
      ],
    },
    { name: "git-only", description: "From a git URL", versions: [{ version: "1.0.0", source: { type: "git" } }] },
    { name: "@deepseek-ai/dsh-theme", description: { zh: "主题" }, versions: [{ version: "2.0.0", source: { type: "npm" } }] },
  ],
};

function registry(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = vi.fn(async (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!key) return { ok: false, status: 404, json: async () => ({}) };
    const body = routes[key];
    if (body instanceof Error) throw body;
    return { ok: true, status: 200, json: async () => body };
  });
  return { fetchImpl, calls };
}

describe("parseFormat1Index", () => {
  it("keeps the latest npm version, the English text and the category; drops entries with no npm version", () => {
    expect(parseFormat1Index(index)).toEqual([
      {
        name: "dsh-plan-note", version: "0.1.2", description: "Inline annotations for plan review",
        homepage: "https://awesome-dsh-plugin.com/p/dsh-plan-note/", category: "workflow",
        text: "dsh-plan-note inline annotations for plan review",
      },
      { name: "@deepseek-ai/dsh-theme", version: "2.0.0", description: "主题", homepage: null, category: null, text: "@deepseek-ai/dsh-theme 主题" },
    ]);
  });

  it("refuses anything but format 1", () => {
    expect(() => parseFormat1Index({ format: 2, plugins: [] })).toThrow(/format 1/);
    expect(() => parseFormat1Index(null)).toThrow(/format 1/);
  });
});

describe("MarketplaceCatalog", () => {
  it("lists index entries with the source's community level, scoped packages at their official level", async () => {
    const { fetchImpl } = registry({ [source("dsh-index").url]: index });
    const catalog = new MarketplaceCatalog({ fetch: fetchImpl });
    const { listings, errors } = await catalog.search([source("dsh-index")], "");
    expect(errors).toEqual([]);
    expect(listings.map((entry) => [entry.name, entry.trustLevel, entry.packageKind, entry.sourceId])).toEqual([
      ["dsh-plan-note", "community-dsh", "microvac", "dsh-index"],
      ["@deepseek-ai/dsh-theme", "official-dsh", "microvac", "dsh-index"],
    ]);
    expect((await catalog.search([source("dsh-index")], "ANNOTATIONS")).listings.map((entry) => entry.name)).toEqual(["dsh-plan-note"]);
  });

  it("fetches an index once per TTL and retries after a failure", async () => {
    let now = 0;
    const url = source("dsh-index").url;
    const { fetchImpl, calls } = registry({ [url]: index });
    const catalog = new MarketplaceCatalog({ fetch: fetchImpl, now: () => now, indexTtlMs: 1000 });
    await catalog.search([source("dsh-index")], "a");
    await catalog.search([source("dsh-index")], "b");
    expect(calls).toHaveLength(1);
    now = 1500;
    await catalog.search([source("dsh-index")], "c");
    expect(calls).toHaveLength(2);

    const failing = registry({ [url]: new Error("offline") });
    const flaky = new MarketplaceCatalog({ fetch: failing.fetchImpl });
    expect((await flaky.search([source("dsh-index")], "")).errors).toEqual([{ sourceId: "dsh-index", message: "offline" }]);
    await flaky.search([source("dsh-index")], "");
    expect(failing.calls).toHaveLength(2);
  });

  it("searches npm by keyword, adds the query, and keeps a package two sources list once", async () => {
    const { fetchImpl, calls } = registry({
      "https://registry.npmjs.org/-/v1/search": {
        objects: [
          { package: { name: "paperclip-plugin-jira", version: "1.4.0", description: "Jira", links: { npm: "https://www.npmjs.com/package/paperclip-plugin-jira" } } },
          { package: { name: "@paperclipai/plugin-slack", version: "0.2.0", links: { homepage: "https://paperclip.ing" } } },
        ],
      },
    });
    const catalog = new MarketplaceCatalog({ fetch: fetchImpl });
    const { listings } = await catalog.search([source("npm-paperclip-plugin"), source("npm-paperclip-adapter")], "jira");
    expect(new URL(calls[0]!).searchParams.get("text")).toBe("keywords:paperclip-plugin jira");
    expect(listings).toEqual([
      expect.objectContaining({ name: "paperclip-plugin-jira", version: "1.4.0", packageKind: "isolated", trustLevel: "community-paperclip", homepage: "https://www.npmjs.com/package/paperclip-plugin-jira" }),
      expect.objectContaining({ name: "@paperclipai/plugin-slack", packageKind: "isolated", trustLevel: "official-paperclip" }),
    ]);
  });

  it("skips disabled sources and the Paperclip catalog, which the UI reads upstream", async () => {
    const { fetchImpl, calls } = registry({});
    const catalog = new MarketplaceCatalog({ fetch: fetchImpl });
    const disabled: MicrovacMarketplaceSource = { ...source("npm-microvac-plugin"), enabled: false };
    expect(await catalog.search([disabled, source("paperclip-catalog")], "")).toEqual({ listings: [], errors: [] });
    expect(calls).toEqual([]);
  });

  it("reads the latest version of a scoped package, null when the registry fails", async () => {
    const { fetchImpl, calls } = registry({ "https://registry.npmjs.org/@acme%2Fcordis-ci/latest": { version: "2.0.0" } });
    const catalog = new MarketplaceCatalog({ fetch: fetchImpl });
    expect(await catalog.latestVersion("@acme/cordis-ci")).toBe("2.0.0");
    expect(calls).toEqual(["https://registry.npmjs.org/@acme%2Fcordis-ci/latest"]);
    expect(await catalog.latestVersion("missing")).toBeNull();
  });
});

describe("isNewerVersion", () => {
  it("compares exact versions", () => {
    expect(isNewerVersion("1.10.0", "1.9.9")).toBe(true);
    expect(isNewerVersion("1.0.0", "1.0.0")).toBe(false);
    expect(isNewerVersion("0.9.0", "1.0.0")).toBe(false);
    expect(isNewerVersion("1.0.0", "1.0.0-beta.2")).toBe(true);
    expect(isNewerVersion("1.0.0-beta.10", "1.0.0-beta.2")).toBe(true);
    expect(isNewerVersion("1.0.0-beta.1", "1.0.0")).toBe(false);
  });
});
