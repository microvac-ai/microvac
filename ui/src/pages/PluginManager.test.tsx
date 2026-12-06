// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { PluginRecord } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginManager } from "./PluginManager";

const listMock = vi.hoisted(() => vi.fn());
const listBundledMock = vi.hoisted(() => vi.fn());
const enableMock = vi.hoisted(() => vi.fn());
const disableMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/plugins", () => ({
  pluginsApi: {
    list: () => listMock(),
    listBundled: () => listBundledMock(),
    install: vi.fn(),
    uninstall: vi.fn(),
    enable: (pluginId: string) => enableMock(pluginId),
    disable: (pluginId: string) => disableMock(pluginId),
  },
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompany: { name: "Acme" } }),
}));

vi.mock("@/context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));

vi.mock("@/context/ToastContext", () => ({
  useToastActions: () => ({ pushToast: vi.fn() }),
}));

vi.mock("@/lib/router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

async function flushReact() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
  }
}

function pluginRecord(overrides: Partial<PluginRecord> = {}): PluginRecord {
  return {
    id: "plugin-1",
    pluginKey: "acme-plugin",
    packageName: "@acme/plugin-example",
    version: "1.0.0",
    apiVersion: 1,
    categories: [],
    manifestJson: {
      id: "acme-plugin",
      displayName: "Acme Plugin",
      description: "An example plugin.",
      version: "1.0.0",
    } as PluginRecord["manifestJson"],
    status: "ready",
    installOrder: 0,
    packagePath: null,
    lastError: null,
    installedAt: new Date("2026-06-01T00:00:00.000Z"),
    updatedAt: new Date("2026-06-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("PluginManager — installed plugins toggle", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    listBundledMock.mockResolvedValue([]);
    enableMock.mockResolvedValue({ ok: true });
    disableMock.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function render(node: ReactNode) {
    root = createRoot(container);
    await act(async () => {
      root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
    });
    await flushReact();
  }

  it("shows a checked toggle for a ready plugin and calls disable when switched off", async () => {
    listMock.mockResolvedValue([pluginRecord({ status: "ready" })]);

    await render(<PluginManager />);

    const toggle = container.querySelector('[role="switch"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      (toggle as HTMLButtonElement).click();
    });
    await flushReact();

    expect(disableMock).toHaveBeenCalledWith("plugin-1");
    expect(enableMock).not.toHaveBeenCalled();
  });

  it("shows an unchecked toggle for a disabled plugin and calls enable when switched on", async () => {
    listMock.mockResolvedValue([pluginRecord({ status: "disabled" })]);

    await render(<PluginManager />);

    const toggle = container.querySelector('[role="switch"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      (toggle as HTMLButtonElement).click();
    });
    await flushReact();

    expect(enableMock).toHaveBeenCalledWith("plugin-1");
    expect(disableMock).not.toHaveBeenCalled();
  });
});
