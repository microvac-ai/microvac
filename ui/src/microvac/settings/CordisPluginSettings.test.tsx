// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacBuiltInPlugin, MicrovacPluginSettings, PluginRecord } from "@paperclipai/shared";
import { ApiError } from "@/api/client";
import { CordisPluginSettings } from "./CordisPluginSettings";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listBuiltIns: vi.fn(),
  listIsolated: vi.fn(),
  listAdapters: vi.fn(),
  updateConfig: vi.fn(),
  installPolicy: vi.fn(),
  previewInstall: vi.fn(),
  install: vi.fn(),
  setDisabled: vi.fn(),
  remove: vi.fn(),
  changeVersion: vi.fn(),
  searchMarketplace: vi.fn(),
  marketplaceSources: vi.fn(),
  updates: vi.fn(),
  listBundled: vi.fn(),
  listAvailableBundled: vi.fn(),
  enableBundled: vi.fn(),
  isolatedEnable: vi.fn(),
  isolatedDisable: vi.fn(),
  adapterSetDisabled: vi.fn(),
  setBreadcrumbs: vi.fn(),
  hermesAdapterGet: vi.fn(),
  hermesAdapterSetEnabled: vi.fn(),
}));
vi.mock("@/api/microvacPlugins", () => ({
  microvacPluginsApi: {
    list: mocks.list,
    listBuiltIns: mocks.listBuiltIns,
    listAvailableBundled: mocks.listAvailableBundled,
    enableBundled: mocks.enableBundled,
    updateConfig: mocks.updateConfig,
    installPolicy: mocks.installPolicy,
    previewInstall: mocks.previewInstall,
    install: mocks.install,
    setDisabled: mocks.setDisabled,
    remove: mocks.remove,
    changeVersion: mocks.changeVersion,
    searchMarketplace: mocks.searchMarketplace,
    marketplaceSources: mocks.marketplaceSources,
    updates: mocks.updates,
  },
}));
vi.mock("@/api/plugins", () => ({
  pluginsApi: { list: mocks.listIsolated, listBundled: mocks.listBundled, enable: mocks.isolatedEnable, disable: mocks.isolatedDisable },
}));
vi.mock("@/api/adapters", () => ({ adaptersApi: { list: mocks.listAdapters, setDisabled: mocks.adapterSetDisabled } }));
vi.mock("@/api/microvacHermesAdapter", () => ({
  microvacHermesAdapterApi: { get: mocks.hermesAdapterGet, setEnabled: mocks.hermesAdapterSetEnabled },
}));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompany: null }), useOptionalCompany: () => null }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plugin: MicrovacPluginSettings = {
  id: "issue-defaults",
  name: "@microvac/plugin-issue-defaults",
  displayName: "Issue defaults",
  description: "Picks who a new issue goes to.",
  version: "0.3.1",
  source: "bundled",
  trustLevel: "internal",
  integrity: null,
  lastError: null,
  disabled: false,
  restartRequired: false,
  state: "running",
  schema: {
    type: "object",
    fields: [{ key: "policy", node: { type: "choice", options: ["unassigned", "last-used"], default: "unassigned" } }],
  },
  config: {},
  secretsSet: [],
};

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.installPolicy.mockResolvedValue({ enabled: false, allowInstallScripts: false });
  mocks.listBuiltIns.mockResolvedValue([]);
  mocks.listIsolated.mockResolvedValue([]);
  mocks.listAdapters.mockResolvedValue([]);
  mocks.updates.mockResolvedValue({});
  mocks.marketplaceSources.mockResolvedValue([]);
  mocks.searchMarketplace.mockResolvedValue({ listings: [], errors: [], hiddenIncompatible: 0 });
  mocks.listBundled.mockResolvedValue([]);
  mocks.listAvailableBundled.mockResolvedValue([]);
  mocks.hermesAdapterGet.mockResolvedValue(undefined);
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

function mount(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(MemoryRouter, { initialEntries: [url] }, createElement(CordisPluginSettings)),
      ),
    ),
  );
}

/** Detail page of the issue-defaults plugin, where its settings form lives. */
async function renderPage() {
  mount("/company/settings/instance/cordis-plugins?plugin=issue-defaults");
  await vi.waitFor(() => expect(container.querySelector("#plugin-issue-defaults-policy")).not.toBeNull());
}

/** The Installed list. */
async function renderList() {
  mount("/company/settings/instance/cordis-plugins");
  await vi.waitFor(() => expect(container.querySelector('[aria-label="Installed plugins"]')).not.toBeNull());
}

/** The Marketplace tab, where the manual install card lives. */
async function renderMarketplace() {
  mount("/company/settings/instance/cordis-plugins?tab=marketplace");
  await vi.waitFor(() => expect(container.querySelector('[role="search"]')).not.toBeNull());
}

function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function button(label: string) {
  return [...container.querySelectorAll("button")].find((node) => node.textContent === label)!;
}

describe("CordisPluginSettings", () => {
  it("saves an edited config and shows the saved state", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.updateConfig.mockImplementation(async (_id: string, body: { config: Record<string, unknown> }) => ({ ...plugin, config: body.config }));
    await renderPage();
    expect(container.querySelector('[data-testid="plugin-detail-header"]')!.textContent).toContain("Issue defaults");
    expect(button("Save settings").disabled).toBe(true);

    choose(container.querySelector<HTMLSelectElement>("#plugin-issue-defaults-policy")!, "1");
    expect(button("Save settings").disabled).toBe(false);
    mocks.list.mockResolvedValue([{ ...plugin, config: { policy: "last-used" } }]);
    act(() => button("Save settings").click());
    await flush();

    expect(mocks.updateConfig).toHaveBeenCalledWith("issue-defaults", { config: { policy: "last-used" } });
    await vi.waitFor(() => expect(button("Save settings").disabled).toBe(true));
    expect(container.querySelector<HTMLSelectElement>("#plugin-issue-defaults-policy")!.value).toBe("1");
  });

  it("shows the schema issues of a rejected config and keeps the edit", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.updateConfig.mockRejectedValue(
      new ApiError("invalid config", 422, { error: "invalid config", details: { issues: ["$.policy expected a choice"] } }),
    );
    await renderPage();
    choose(container.querySelector<HTMLSelectElement>("#plugin-issue-defaults-policy")!, "1");
    act(() => button("Save settings").click());
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("$.policy expected a choice");
    expect(container.querySelector<HTMLSelectElement>("#plugin-issue-defaults-policy")!.value).toBe("1");
    expect(button("Save settings").disabled).toBe(false);
  });

  it("says why the list cannot load", async () => {
    mocks.list.mockRejectedValue(new ApiError("Instance admin access required", 403, { error: "Instance admin access required" }));
    mount("/company/settings/instance/cordis-plugins");
    await vi.waitFor(() => expect(container.textContent).not.toContain("Loading plugins"));
    expect(container.querySelector("#plugin-issue-defaults-policy")).toBeNull();
  });

  it("installs a plugin only after the admin reviewed the exact version", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.installPolicy.mockResolvedValue({ enabled: true, allowInstallScripts: false });
    const preview = {
      name: "@acme/cordis-ci", version: "1.2.3", description: "CI block reason", integrity: "sha512-reviewed",
      installScripts: ["postinstall"], installScriptsBlocked: true, alreadyListed: false, trustLevel: "custom",
    };
    mocks.previewInstall.mockResolvedValue(preview);
    mocks.install.mockResolvedValue({ ...plugin, id: "abc", name: "@acme/cordis-ci" });
    await renderMarketplace();
    await vi.waitFor(() => expect(container.querySelector("#plugin-install-name")).not.toBeNull());
    expect(container.textContent).toContain("npm install scripts are skipped on this instance.");
    expect(button("Review package").disabled).toBe(true);

    type("#plugin-install-name", "@acme/cordis-ci");
    type("#plugin-install-version", "1.2.3");
    act(() => button("Review package").click());
    await vi.waitFor(() => expect(container.querySelector('[data-testid="plugin-install-preview"]')).not.toBeNull());
    expect(mocks.previewInstall).toHaveBeenCalledWith({ name: "@acme/cordis-ci", version: "1.2.3" });
    const reviewed = container.querySelector('[data-testid="plugin-install-preview"]')!.textContent;
    expect(reviewed).toContain("sha512-reviewed");
    expect(reviewed).toContain("postinstall");
    expect(reviewed).toContain("skipped");
    expect(mocks.install).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Custom");
    expect(button("Approve and install").disabled).toBe(true);
    act(() => (container.querySelector('[data-testid="trust-consent"] button[role="checkbox"]') as HTMLButtonElement).click());
    expect(button("Approve and install").disabled).toBe(false);

    act(() => button("Approve and install").click());
    await flush();
    expect(mocks.install).toHaveBeenCalledWith({ name: "@acme/cordis-ci", version: "1.2.3", integrity: "sha512-reviewed" });
    await vi.waitFor(() => expect(container.querySelector('[data-testid="plugin-install-preview"]')).toBeNull());
  });

  it("hides the install card when the instance turns UI installs off", async () => {
    mocks.list.mockResolvedValue([plugin]);
    await renderMarketplace();
    await flush();
    expect(container.querySelector("#plugin-install-name")).toBeNull();
  });

  it("lists every kind of installed plugin with its trust level and where it leads", async () => {
    const builtIn: MicrovacBuiltInPlugin = {
      id: "paperclip-server", name: "@paperclipai/server", displayName: "Paperclip server",
      description: "The upstream control plane.", version: "0.3.1", state: "running", trustLevel: "internal",
    };
    const isolated = {
      id: "p-1", pluginKey: "acme.linear", packageName: "paperclip-plugin-linear", version: "2.0.0", status: "error",
      packagePath: null, lastError: "worker crashed", manifestJson: { displayName: "Linear sync", description: "Syncs issues." },
    } as unknown as PluginRecord;
    mocks.list.mockResolvedValue([{ ...plugin, id: "dsh", name: "@deepseek-ai/dsh-tools", displayName: "Dsh tools", source: "npm", trustLevel: "official-dsh" }, plugin]);
    mocks.listBuiltIns.mockResolvedValue([builtIn]);
    mocks.listIsolated.mockResolvedValue([isolated]);
    mocks.listAdapters.mockResolvedValue([
      { type: "claude_local", label: "Claude", source: "builtin", loaded: true, disabled: false },
      { type: "acme_cli", label: "Acme CLI", source: "external", packageName: "acme-adapter", version: "1.0.0", loaded: true, disabled: false },
    ]);
    await renderList();
    await vi.waitFor(() => expect(container.querySelectorAll("[data-plugin-row]")).toHaveLength(5));

    const row = (key: string) => container.querySelector(`[data-plugin-row="${key}"]`)!;
    expect(row("microvac:issue-defaults").querySelector("a")!.getAttribute("href")).toBe(
      "/company/settings/instance/cordis-plugins?plugin=issue-defaults",
    );
    expect(row("microvac:dsh").querySelector("[data-trust-level]")!.getAttribute("data-trust-level")).toBe("official-dsh");
    expect(row("builtin:paperclip-server").querySelector("a")).toBeNull();
    expect(row("builtin:paperclip-server").textContent).toContain("Internal");
    expect(row("isolated:p-1").querySelector("a")!.getAttribute("href")).toBe("/company/settings/instance/plugins/p-1");
    expect(row("isolated:p-1").textContent).toContain("Linear sync");
    expect(row("isolated:p-1").textContent).toContain("Paperclip community");
    expect(row("isolated:p-1").textContent).toContain("Error");
    expect(row("adapter:acme_cli").querySelector("a")!.getAttribute("href")).toBe("/company/settings/instance/adapters");
    expect(container.querySelector('[data-plugin-row="adapter:claude_local"]')).toBeNull();
  });

  it("gives every disableable row its own toggle, red-flagging the built-in as having none", async () => {
    const builtIn: MicrovacBuiltInPlugin = {
      id: "paperclip-server", name: "@paperclipai/server", displayName: "Paperclip server",
      description: "The upstream control plane.", version: "0.3.1", state: "running", trustLevel: "internal",
    };
    const isolatedRunning = {
      id: "p-1", pluginKey: "acme.linear", packageName: "paperclip-plugin-linear", version: "2.0.0", status: "ready",
      packagePath: null, lastError: null, manifestJson: { displayName: "Linear sync", description: "Syncs issues." },
    } as unknown as PluginRecord;
    mocks.list.mockResolvedValue([plugin]);
    mocks.listBuiltIns.mockResolvedValue([builtIn]);
    mocks.listIsolated.mockResolvedValue([isolatedRunning]);
    mocks.listAdapters.mockResolvedValue([
      { type: "acme_cli", label: "Acme CLI", source: "external", packageName: "acme-adapter", version: "1.0.0", loaded: true, disabled: true },
    ]);
    await renderList();
    await vi.waitFor(() => expect(container.querySelectorAll("[data-plugin-row]")).toHaveLength(4));

    const row = (key: string) => container.querySelector(`[data-plugin-row="${key}"]`)!;
    expect(row("builtin:paperclip-server").querySelector('button[role="switch"]')).toBeNull();

    const microvacSwitch = row("microvac:issue-defaults").querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(microvacSwitch.getAttribute("aria-checked")).toBe("true");
    mocks.setDisabled.mockResolvedValue({ ...plugin, disabled: true });
    act(() => microvacSwitch.click());
    await flush();
    expect(mocks.setDisabled).toHaveBeenCalledWith("issue-defaults", true);

    const isolatedSwitch = row("isolated:p-1").querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(isolatedSwitch.getAttribute("aria-checked")).toBe("true");
    mocks.isolatedDisable.mockResolvedValue({ ok: true });
    act(() => isolatedSwitch.click());
    await flush();
    expect(mocks.isolatedDisable).toHaveBeenCalledWith("p-1");
    expect(mocks.isolatedEnable).not.toHaveBeenCalled();

    const adapterSwitch = row("adapter:acme_cli").querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(adapterSwitch.getAttribute("aria-checked")).toBe("false");
    mocks.adapterSetDisabled.mockResolvedValue({ type: "acme_cli", disabled: false, changed: true });
    act(() => adapterSwitch.click());
    await flush();
    expect(mocks.adapterSetDisabled).toHaveBeenCalledWith("acme_cli", false);
  });

  it("flags an npm plugin the registry has a newer version of", async () => {
    mocks.list.mockResolvedValue([plugin, { ...plugin, id: "ci", name: "@acme/ci", displayName: "Ci", source: "npm", version: "1.0.0" }]);
    mocks.updates.mockResolvedValue({ ci: "2.0.0" });
    await renderList();
    await vi.waitFor(() => expect(container.querySelector('[data-plugin-row="microvac:ci"]')?.textContent).toContain("Update available: 2.0.0"));
    expect(container.querySelector('[data-plugin-row="microvac:issue-defaults"]')!.textContent).not.toContain("Update available");
  });

  it("still lists the Microvac plugins when another kind cannot load", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.listIsolated.mockRejectedValue(new ApiError("boom", 500, { error: "boom" }));
    await renderList();
    await vi.waitFor(() => expect(container.querySelector('[role="status"]')?.textContent).toContain("isolated plugins"));
    expect(container.querySelector('[data-plugin-row="microvac:issue-defaults"]')).not.toBeNull();
  });

  it("shows a Microvac plugin's header and technical details", async () => {
    mocks.list.mockResolvedValue([{ ...plugin, source: "npm", trustLevel: "community-microvac", integrity: "sha512-xyz", lastError: "boom", state: "failed" }]);
    await renderPage();
    const header = container.querySelector('[data-testid="plugin-detail-header"]')!.textContent;
    expect(header).toContain("Picks who a new issue goes to.");
    expect(header).toContain("0.3.1");
    expect(header).toContain("Failed");
    expect(header).toContain("Microvac community");
    expect(container.querySelector('[data-testid="plugin-lifecycle"]')).not.toBeNull();
    const details = container.querySelector('[data-testid="plugin-technical-details"]')!;
    expect(details.hasAttribute("open")).toBe(false);
    expect(details.textContent).toContain("@microvac/plugin-issue-defaults");
    expect(details.textContent).toContain("sha512-xyz");
    expect(details.textContent).toContain("boom");
    expect(container.querySelector('a[href="/company/settings/instance/cordis-plugins"]')!.textContent).toContain("All plugins");
  });

  it("says when the requested plugin is not in microvac.yml", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mount("/company/settings/instance/cordis-plugins?plugin=gone");
    await vi.waitFor(() => expect(container.textContent).toContain("No plugin with the id gone"));
  });

  it("enables a bundled plugin in place with the toggle, then refreshes the list", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.listAvailableBundled.mockResolvedValue([
      { name: "@microvac/plugin-wayfinder", displayName: "Wayfinder", description: "Guided initiatives", version: "0.2.0-rc.7" },
    ]);
    mocks.enableBundled.mockResolvedValue({ ...plugin, id: "wayfinder", name: "@microvac/plugin-wayfinder", displayName: "Wayfinder" });
    await renderList();
    await vi.waitFor(() => expect(container.querySelector('[data-plugin-row="bundled:@microvac/plugin-wayfinder"]')).not.toBeNull());
    const row = container.querySelector('[data-plugin-row="bundled:@microvac/plugin-wayfinder"]')!;
    expect(row.textContent).toContain("Not enabled");
    expect(row.querySelector("a")).toBeNull();

    mocks.list.mockResolvedValue([plugin, { ...plugin, id: "wayfinder", name: "@microvac/plugin-wayfinder", displayName: "Wayfinder" }]);
    mocks.listAvailableBundled.mockResolvedValue([]);
    act(() => (row.querySelector('button[role="switch"]') as HTMLButtonElement).click());
    await flush();

    expect(mocks.enableBundled).toHaveBeenCalledWith({ name: "@microvac/plugin-wayfinder" });
    await vi.waitFor(() => expect(container.querySelector('[data-plugin-row="bundled:@microvac/plugin-wayfinder"]')).toBeNull());
    expect(container.querySelector('[data-plugin-row="microvac:wayfinder"]')).not.toBeNull();
  });

  it("shows why enabling a bundled plugin failed", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.listAvailableBundled.mockResolvedValue([
      { name: "@microvac/plugin-wayfinder", displayName: "Wayfinder", description: null, version: "0.2.0-rc.7" },
    ]);
    mocks.enableBundled.mockRejectedValue(new ApiError("conflict", 409, { error: "already listed" }));
    await renderList();
    const row = await vi.waitFor(() => container.querySelector('[data-plugin-row="bundled:@microvac/plugin-wayfinder"]')!);
    act(() => (row.querySelector('button[role="switch"]') as HTMLButtonElement).click());
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("already listed");
  });

  it("names the affected agents and confirms before disabling the Hermes adapter (ADR 0008)", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.hermesAdapterGet.mockResolvedValue({
      id: "hermes-adapter", name: "@paperclipai/hermes-paperclip-adapter", displayName: "Hermes adapter",
      description: "Runs Hermes agents.", version: "1.4.0", trustLevel: "internal", state: "running",
      enabled: true, changedAt: null, changedBy: null,
      affectedAgents: [{ id: "a1", name: "Kenji", companyId: "c1", companyName: "Acme", adapterType: "hermes_local" }],
    });
    await renderList();
    const row = await vi.waitFor(() => container.querySelector('[data-plugin-row="hermes-adapter:hermes-adapter"]')!);
    const hermesSwitch = row.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(hermesSwitch.getAttribute("aria-checked")).toBe("true");

    act(() => hermesSwitch.click());
    await flush();
    expect(mocks.hermesAdapterSetEnabled).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Kenji (Acme)");
    expect(document.body.textContent).toContain("Kenji (Acme)");

    mocks.hermesAdapterSetEnabled.mockResolvedValue({
      id: "hermes-adapter", name: "@paperclipai/hermes-paperclip-adapter", displayName: "Hermes adapter",
      description: "Runs Hermes agents.", version: "1.4.0", trustLevel: "internal", state: "stopped",
      enabled: false, changedAt: "2026-12-16T00:00:00.000Z", changedBy: { type: "user", id: "u1" },
      affectedAgents: [{ id: "a1", name: "Kenji", companyId: "c1", companyName: "Acme", adapterType: "hermes_local" }],
    });
    act(() => ([...document.body.querySelectorAll("button")].find((node) => node.textContent === "Disable") as HTMLButtonElement).click());
    await flush();
    expect(mocks.hermesAdapterSetEnabled).toHaveBeenCalledWith({ enabled: false });
  });
});

function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
