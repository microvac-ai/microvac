// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ list: vi.fn(), setEnabled: vi.fn(), deleteData: vi.fn() }));
vi.mock("@/api/microvacPlugins", () => ({ companyPluginsApi: api }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "c1", selectedCompany: { id: "c1", name: "Acme" } }),
}));
const setSwitchedOffPlugins = vi.hoisted(() => vi.fn());
vi.mock("../pages/registry", () => ({ setSwitchedOffPlugins }));

import { CompanyPluginsSection, CompanyPluginsSync } from "./CompanyPlugins";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sales = { id: "sales", name: "@microvac/plugin-sales", displayName: "Sales", enabled: true, hasData: true };
let root: Root;
let container: HTMLElement;

beforeEach(async () => {
  api.list.mockResolvedValue([sales]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CompanyPluginsSync />
        <CompanyPluginsSection />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => expect(container.querySelector('[role="switch"]')).not.toBeNull());
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

const click = () => act(async () => container.querySelector<HTMLButtonElement>('[role="switch"]')!.click());

it("switches a plugin off for the selected company and hides its pages at once", async () => {
  api.setEnabled.mockResolvedValue([{ ...sales, enabled: false }]);
  expect(container.textContent).toContain("Acme");
  await click();
  expect(api.setEnabled).toHaveBeenCalledWith("c1", "sales", false);
  await vi.waitFor(() => expect(setSwitchedOffPlugins).toHaveBeenLastCalledWith(["@microvac/plugin-sales"]));
  expect(container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
});

it("shows why a switch was refused and leaves it on", async () => {
  api.setEnabled.mockRejectedValue(new Error("Board access required"));
  await click();
  await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe("Board access required"));
  expect(container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
});

it("deletes the data of a plugin that is off, after a confirmation", async () => {
  const button = (scope: ParentNode, text: string) => [...scope.querySelectorAll("button")].find((item) => item.textContent === text);
  expect(button(container, "Delete data")).toBeUndefined();
  api.setEnabled.mockResolvedValue([{ ...sales, enabled: false }]);
  api.deleteData.mockResolvedValue([{ ...sales, enabled: false, hasData: false }]);
  await click();
  await vi.waitFor(() => expect(button(container, "Delete data")).toBeDefined());
  await act(async () => button(container, "Delete data")!.click());
  const dialog = document.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain("Acme");
  expect(api.deleteData).not.toHaveBeenCalled();
  await act(async () => button(dialog, "Delete data")!.click());
  expect(api.deleteData).toHaveBeenCalledWith("c1", "sales");
  await vi.waitFor(() => expect(button(container, "Delete data")).toBeUndefined());
});
