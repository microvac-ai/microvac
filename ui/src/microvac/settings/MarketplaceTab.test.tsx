// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MICROVAC_MARKETPLACE_SOURCES, type MicrovacMarketplaceListing } from "@paperclipai/shared";
import { MarketplaceTab, paperclipCatalogListings } from "./MarketplaceTab";
import { sourceFromInput } from "./MarketplaceSources";

const mocks = vi.hoisted(() => ({
  searchMarketplace: vi.fn(),
  marketplaceSources: vi.fn(),
  saveMarketplaceSources: vi.fn(),
  previewInstall: vi.fn(),
  install: vi.fn(),
  listBundled: vi.fn(),
  installIsolated: vi.fn(),
  installAdapter: vi.fn(),
}));
vi.mock("@/api/microvacPlugins", () => ({
  microvacPluginsApi: {
    searchMarketplace: mocks.searchMarketplace,
    marketplaceSources: mocks.marketplaceSources,
    saveMarketplaceSources: mocks.saveMarketplaceSources,
    previewInstall: mocks.previewInstall,
    install: mocks.install,
  },
}));
vi.mock("@/api/plugins", () => ({ pluginsApi: { listBundled: mocks.listBundled, install: mocks.installIsolated } }));
vi.mock("@/api/adapters", () => ({ adaptersApi: { install: mocks.installAdapter } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const listing = (overrides: Partial<MicrovacMarketplaceListing>): MicrovacMarketplaceListing => ({
  name: "pkg", displayName: "Pkg", description: null, version: "1.0.0", sourceId: "npm-microvac-plugin",
  packageKind: "microvac", trustLevel: "community-microvac", homepage: null, category: null, ...overrides,
});

const listings = [
  listing({ name: "@acme/cordis-ci", displayName: "Cordis ci", description: "CI block reason" }),
  listing({ name: "paperclip-plugin-jira", displayName: "Jira", packageKind: "isolated", trustLevel: "community-paperclip", sourceId: "npm-paperclip-plugin" }),
  listing({ name: "@paperclipai/adapter-acme", displayName: "Acme", packageKind: "adapter", trustLevel: "official-paperclip", sourceId: "npm-paperclip-adapter" }),
  listing({ name: "@acme/installed", displayName: "Already here" }),
];

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.marketplaceSources.mockResolvedValue(DEFAULT_MICROVAC_MARKETPLACE_SOURCES);
  mocks.searchMarketplace.mockResolvedValue({ listings, errors: [{ sourceId: "dsh-index", message: "offline" }], hiddenIncompatible: 0 });
  mocks.listBundled.mockResolvedValue([
    { packageName: "@paperclipai/plugin-slack", pluginKey: "slack", displayName: "Slack", description: "Posts to Slack", localPath: "/opt/plugins/slack", tag: "first-party", experimental: false, hasBuiltEntrypoints: true },
  ]);
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

async function render(rows = 5) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() =>
    root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MarketplaceTab, { installedNames: new Set(["@acme/installed"]) }))),
  );
  await vi.waitFor(() => expect(container.querySelectorAll('[data-testid="marketplace-listings"] li')).toHaveLength(rows));
}

const buttons = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].filter((node) => node.textContent === label);
const row = (name: string) => [...container.querySelectorAll('[data-testid="marketplace-listings"] li')].find((li) => li.textContent?.includes(name))!;
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const tick = () => act(() => (dialog()!.querySelector('button[role="checkbox"]') as HTMLButtonElement).click());

describe("MarketplaceTab", () => {
  it("lists every source with its trust level, marks installed packages and names the sources that failed", async () => {
    await render();
    expect(row("Slack").textContent).toContain("Official Paperclip");
    expect(row("Cordis ci").textContent).toContain("Microvac community");
    expect(buttons(row("Already here"), "Install")).toHaveLength(0);
    expect(row("Already here").textContent).toContain("Installed");
    expect(container.textContent).toContain("Not searched: DSH plugin index (offline)");
  });

  it("reviews a Microvac plugin, shows the server's trust level and installs the reviewed integrity after consent", async () => {
    mocks.previewInstall.mockResolvedValue({
      name: "@acme/cordis-ci", version: "1.0.0", description: null, integrity: "sha512-reviewed",
      installScripts: [], installScriptsBlocked: true, alreadyListed: false, trustLevel: "community-microvac",
    });
    mocks.install.mockResolvedValue({});
    await render();
    act(() => buttons(row("Cordis ci"), "Install")[0]!.click());
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="listing-preview"]')).toBeTruthy());
    expect(mocks.previewInstall).toHaveBeenCalledWith({ name: "@acme/cordis-ci", version: "1.0.0" });
    expect(dialog()!.textContent).toContain("This code gets full server rights");
    const install = buttons(dialog()!, "Install")[0]!;
    expect(install.disabled).toBe(true);
    tick();
    expect(install.disabled).toBe(false);
    act(() => install.click());
    await flush();
    expect(mocks.install).toHaveBeenCalledWith({ name: "@acme/cordis-ci", version: "1.0.0", integrity: "sha512-reviewed" });
  });

  it("sends an isolated plugin to the plugin install route and an adapter to the adapter route", async () => {
    mocks.installIsolated.mockResolvedValue({});
    mocks.installAdapter.mockResolvedValue({});
    await render();
    act(() => buttons(row("Jira"), "Install")[0]!.click());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.textContent).toContain("Runs in its own worker process");
    tick();
    act(() => buttons(dialog()!, "Install")[0]!.click());
    await flush();
    expect(mocks.installIsolated).toHaveBeenCalledWith({ packageName: "paperclip-plugin-jira", version: "1.0.0" });
    await vi.waitFor(() => expect(dialog()).toBeNull());

    act(() => buttons(row("Acme"), "Install")[0]!.click());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    // Official: no consent box.
    expect(dialog()!.querySelector('button[role="checkbox"]')).toBeNull();
    act(() => buttons(dialog()!, "Install")[0]!.click());
    await flush();
    expect(mocks.installAdapter).toHaveBeenCalledWith({ packageName: "@paperclipai/adapter-acme", version: "1.0.0" });
    expect(mocks.previewInstall).not.toHaveBeenCalled();
  });

  it("installs a Paperclip catalog plugin from its bundled path", async () => {
    mocks.installIsolated.mockResolvedValue({});
    await render();
    act(() => buttons(row("Slack"), "Install")[0]!.click());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    act(() => buttons(dialog()!, "Install")[0]!.click());
    await flush();
    expect(mocks.installIsolated).toHaveBeenCalledWith({ packageName: "/opt/plugins/slack", isLocalPath: true });
  });

  it("shows the compatibility of DSH listings and reveals the hidden incompatible ones on request", async () => {
    const dsh = (overrides: Partial<MicrovacMarketplaceListing>) =>
      listing({ sourceId: "dsh-index", trustLevel: "community-dsh", category: "ui", ...overrides });
    mocks.searchMarketplace.mockImplementation(async (_q: string, includeIncompatible?: boolean) => ({
      listings: [
        dsh({ name: "dsh-claude-style", displayName: "Claude style", compatibility: "compatible" }),
        dsh({ name: "dsh-new", displayName: "Brand new", compatibility: "unknown" }),
        ...(includeIncompatible
          ? [dsh({ name: "dsh-pet", displayName: "Pet", compatibility: "incompatible", missingServices: ["@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-llm"] })]
          : []),
      ],
      errors: [],
      hiddenIncompatible: includeIncompatible ? 0 : 3,
    }));
    await render(3);
    expect(mocks.searchMarketplace).toHaveBeenLastCalledWith("", false);
    expect(row("Brand new").textContent).toContain("Compatibility unknown");
    expect(row("Claude style").textContent).not.toContain("Compatibility unknown");
    expect(row("Claude style").textContent).not.toContain("Incompatible");
    const toggle = container.querySelector('[aria-label="Show incompatible plugins"]') as HTMLButtonElement;
    expect(toggle.closest("div")!.textContent).toContain("3 incompatible hidden");

    act(() => toggle.click());
    await vi.waitFor(() => expect(container.textContent).toContain("Pet"));
    expect(mocks.searchMarketplace).toHaveBeenLastCalledWith("", true);
    expect(row("Pet").textContent).toContain("Incompatible");
    expect(row("Pet").textContent).toContain("Needs @deepseek-ai/dsh-client-connection, @deepseek-ai/dsh-llm");
  });

  it("does not offer the toggle when nothing is hidden", async () => {
    await render();
    expect(container.querySelector('[aria-label="Show incompatible plugins"]')).toBeNull();
  });

  it("saves a source toggle and an added index to microvac.yml", async () => {
    mocks.saveMarketplaceSources.mockImplementation(async (sources) => sources);
    await render();
    act(() => (container.querySelector('[aria-label="Search DSH plugin index"]') as HTMLButtonElement).click());
    await flush();
    expect(mocks.saveMarketplaceSources.mock.calls[0]![0].find((source: { id: string }) => source.id === "dsh-index").enabled).toBe(false);
  });
});

describe("sourceFromInput", () => {
  it("reads an https URL as an index and anything else as an npm keyword, with a free id", () => {
    expect(sourceFromInput("https://plugins.acme.dev/index.json", new Set())).toMatchObject({
      id: "plugins-acme-dev", kind: "index", url: "https://plugins.acme.dev/index.json", ecosystem: "custom", packageKind: "microvac",
    });
    expect(sourceFromInput(" Acme-Plugin ", new Set(["npm-acme-plugin"]))).toMatchObject({
      id: "npm-acme-plugin-2", kind: "npm-keyword", keyword: "acme-plugin", label: "npm: acme-plugin",
    });
  });
});

describe("paperclipCatalogListings", () => {
  it("keeps the built catalog plugins matching the query", () => {
    const source = DEFAULT_MICROVAC_MARKETPLACE_SOURCES.find((entry) => entry.id === "paperclip-catalog")!;
    const plugins = [
      { packageName: "@paperclipai/plugin-slack", pluginKey: "slack", displayName: "Slack", description: "", localPath: "/a", tag: "first-party" as const, experimental: false, hasBuiltEntrypoints: true },
      { packageName: "plugin-unbuilt", pluginKey: "u", displayName: "Unbuilt", description: "", localPath: "/b", tag: "example" as const, experimental: false, hasBuiltEntrypoints: false },
    ];
    expect(paperclipCatalogListings(source, plugins, "").map((entry) => entry.name)).toEqual(["@paperclipai/plugin-slack"]);
    expect(paperclipCatalogListings(source, plugins, "jira")).toEqual([]);
  });
});
