// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacPluginSettings } from "@paperclipai/shared";
import { ApiError } from "@/api/client";
import { CordisPluginSettings } from "./CordisPluginSettings";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateConfig: vi.fn(),
  installPolicy: vi.fn(),
  previewInstall: vi.fn(),
  install: vi.fn(),
  setBreadcrumbs: vi.fn(),
}));
vi.mock("@/api/microvacPlugins", () => ({
  microvacPluginsApi: {
    list: mocks.list,
    updateConfig: mocks.updateConfig,
    installPolicy: mocks.installPolicy,
    previewInstall: mocks.previewInstall,
    install: mocks.install,
  },
}));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plugin: MicrovacPluginSettings = {
  id: "issue-defaults",
  name: "@microvac/plugin-issue-defaults",
  disabled: false,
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

async function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(CordisPluginSettings))));
  await vi.waitFor(() => expect(container.querySelector("#plugin-issue-defaults-policy")).not.toBeNull());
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
    expect(container.textContent).toContain("@microvac/plugin-issue-defaults");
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
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(CordisPluginSettings))));
    await vi.waitFor(() => expect(container.textContent).not.toContain("Loading plugins"));
    expect(container.querySelector("#plugin-issue-defaults-policy")).toBeNull();
  });

  it("installs a plugin only after the admin reviewed the exact version", async () => {
    mocks.list.mockResolvedValue([plugin]);
    mocks.installPolicy.mockResolvedValue({ enabled: true, allowInstallScripts: false });
    const preview = {
      name: "@acme/cordis-ci", version: "1.2.3", description: "CI block reason", integrity: "sha512-reviewed",
      installScripts: ["postinstall"], installScriptsBlocked: true, alreadyListed: false,
    };
    mocks.previewInstall.mockResolvedValue(preview);
    mocks.install.mockResolvedValue({ ...plugin, id: "abc", name: "@acme/cordis-ci" });
    await renderPage();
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

    act(() => button("Approve and install").click());
    await flush();
    expect(mocks.install).toHaveBeenCalledWith({ name: "@acme/cordis-ci", version: "1.2.3", integrity: "sha512-reviewed" });
    await vi.waitFor(() => expect(container.querySelector('[data-testid="plugin-install-preview"]')).toBeNull());
  });

  it("hides the install card when the instance turns UI installs off", async () => {
    mocks.list.mockResolvedValue([plugin]);
    await renderPage();
    await flush();
    expect(container.querySelector("#plugin-install-name")).toBeNull();
  });
});

function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
