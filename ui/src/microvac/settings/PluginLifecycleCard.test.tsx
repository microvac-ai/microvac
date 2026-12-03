// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacPluginSettings } from "@paperclipai/shared";
import { ApiError } from "@/api/client";
import { PluginLifecycleCard } from "./PluginLifecycleCard";

const mocks = vi.hoisted(() => ({
  installPolicy: vi.fn(),
  previewInstall: vi.fn(),
  setDisabled: vi.fn(),
  remove: vi.fn(),
  changeVersion: vi.fn(),
}));
vi.mock("@/api/microvacPlugins", () => ({ microvacPluginsApi: mocks }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompany: null }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const npmPlugin: MicrovacPluginSettings = {
  id: "ci", name: "@acme/cordis-ci", displayName: "Cordis ci", description: null, version: "1.0.0", source: "npm",
  trustLevel: "custom", integrity: "sha512-old", lastError: null, disabled: false, restartRequired: false,
  state: "running", schema: null, config: {}, secretsSet: [],
};

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.installPolicy.mockResolvedValue({ enabled: true, allowInstallScripts: false });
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

async function render(plugin: MicrovacPluginSettings) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          MemoryRouter,
          { initialEntries: ["/company/settings/instance/cordis-plugins?plugin=ci"] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/company/settings/instance/cordis-plugins",
              element: createElement("div", null, createElement("span", { "data-testid": "location" }, "plugins"), createElement(PluginLifecycleCard, { plugin })),
            }),
          ),
        ),
      ),
    ),
  );
  await flush();
}

function button(label: string, scope: ParentNode = document.body) {
  return [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
}

function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("PluginLifecycleCard", () => {
  it("disables a running plugin and enables a disabled one", async () => {
    mocks.setDisabled.mockResolvedValue({ ...npmPlugin, disabled: true });
    await render(npmPlugin);
    act(() => button("Disable")!.click());
    await flush();
    expect(mocks.setDisabled).toHaveBeenCalledWith("ci", true);

    act(() => root!.unmount());
    root = undefined;
    await render({ ...npmPlugin, disabled: true });
    expect(container.textContent).toContain("The plugin is stopped. Its settings are kept.");
    act(() => button("Enable")!.click());
    await flush();
    expect(mocks.setDisabled).toHaveBeenLastCalledWith("ci", false);
  });

  it("removes the plugin only after the admin confirms", async () => {
    mocks.remove.mockResolvedValue({ plugin: npmPlugin, packageRemoved: true });
    await render(npmPlugin);
    expect(container.textContent).toContain("and its npm package");
    act(() => button("Remove")!.click());
    await flush();
    expect(document.body.textContent).toContain("Remove Cordis ci?");
    expect(mocks.remove).not.toHaveBeenCalled();
    act(() => button("Remove plugin")!.click());
    await flush();
    expect(mocks.remove).toHaveBeenCalledWith("ci");
  });

  it("changes the version only after the admin reviewed it, sending the reviewed integrity", async () => {
    mocks.previewInstall.mockResolvedValue({
      name: "@acme/cordis-ci", version: "2.0.0", description: null, integrity: "sha512-new",
      installScripts: [], installScriptsBlocked: false, alreadyListed: true, trustLevel: "official-microvac",
    });
    mocks.changeVersion.mockResolvedValue({ ...npmPlugin, restartRequired: true });
    await render(npmPlugin);
    await vi.waitFor(() => expect(button("Review version")).toBeDefined());
    expect(button("Review version")!.disabled).toBe(true);
    type("#plugin-ci-version", "1.0.0");
    expect(button("Review version")!.disabled).toBe(true);
    type("#plugin-ci-version", "2.0.0");
    act(() => button("Review version")!.click());
    await vi.waitFor(() => expect(container.querySelector('[data-testid="plugin-version-preview"]')).not.toBeNull());
    expect(mocks.previewInstall).toHaveBeenCalledWith({ name: "@acme/cordis-ci", version: "2.0.0" });
    expect(container.querySelector('[data-testid="plugin-version-preview"]')!.textContent).toContain("sha512-new");
    expect(mocks.changeVersion).not.toHaveBeenCalled();
    act(() => button("Approve and install 2.0.0")!.click());
    await flush();
    expect(mocks.changeVersion).toHaveBeenCalledWith("ci", { version: "2.0.0", integrity: "sha512-new" });
  });

  it("says the previous version was put back when the new one does not start", async () => {
    mocks.previewInstall.mockResolvedValue({
      name: "@acme/cordis-ci", version: "2.0.0", description: null, integrity: "sha512-new",
      installScripts: [], installScriptsBlocked: false, alreadyListed: true, trustLevel: "official-microvac",
    });
    const message = "@acme/cordis-ci@2.0.0 was not kept, back on 1.0.0. @acme/cordis-ci does not start: Error: boom";
    mocks.changeVersion.mockRejectedValue(new ApiError(message, 422, { error: message, details: { code: "plugin_version_rolled_back" } }));
    await render(npmPlugin);
    await vi.waitFor(() => expect(container.querySelector("#plugin-ci-version")).not.toBeNull());
    type("#plugin-ci-version", "2.0.0");
    act(() => button("Review version")!.click());
    await vi.waitFor(() => expect(button("Approve and install 2.0.0")).toBeDefined());
    act(() => button("Approve and install 2.0.0")!.click());
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("back on 1.0.0"));
  });

  it("offers no version change for a package Microvac ships, or when UI installs are off", async () => {
    await render({ ...npmPlugin, source: "bundled" });
    expect(container.querySelector("#plugin-ci-version")).toBeNull();
    expect(container.textContent).toContain("Ships with Microvac");
    expect(container.textContent).not.toContain("and its npm package");

    act(() => root!.unmount());
    root = undefined;
    mocks.installPolicy.mockResolvedValue({ enabled: false, allowInstallScripts: false });
    await render(npmPlugin);
    expect(container.querySelector("#plugin-ci-version")).toBeNull();
    expect(button("Disable")).toBeDefined();
  });

  it("says when a new version waits for the next restart", async () => {
    await render({ ...npmPlugin, restartRequired: true });
    expect(container.querySelector('[role="status"]')!.textContent).toContain("next server restart");
  });
});
