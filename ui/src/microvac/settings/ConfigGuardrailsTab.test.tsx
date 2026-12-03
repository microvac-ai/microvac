// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigGuardrailsTab } from "./ConfigGuardrailsTab";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  set: vi.fn(),
  grants: vi.fn(),
  setGrant: vi.fn(),
  confirmations: vi.fn(),
  daneel: vi.fn(),
  provisionDaneel: vi.fn(),
  company: { selectedCompanyId: "c1" as string | null, selectedCompany: { name: "Acme" } },
}));
vi.mock("@/api/microvacConfig", () => ({ microvacConfigApi: mocks }));
vi.mock("@/context/CompanyContext", () => ({ useOptionalCompany: () => mocks.company }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({ values: { "microvac.delegationMode": "confirm" }, unknown: [] });
  mocks.set.mockResolvedValue({ status: "applied", changes: [], key: {} });
  mocks.grants.mockResolvedValue([
    { agentId: "a1", agentName: "Builder", companyId: "c1", companyName: "Acme", granted: false, implicit: false },
    { agentId: "d1", agentName: "Daneel", companyId: "c1", companyName: "Acme", granted: true, implicit: true },
  ]);
  mocks.setGrant.mockResolvedValue({ agentId: "a1", granted: true, changed: true });
  mocks.confirmations.mockResolvedValue([
    {
      id: "k1",
      key: "plugins.p.disabled",
      value: true,
      before: false,
      reason: "risky",
      status: "pending",
      expiresAt: "2026-12-04T10:00:00.000Z",
    },
  ]);
  mocks.daneel.mockResolvedValue({ enabled: true, agent: null, codeChangeAssignee: null, reportToAgentId: null, reportToSource: null });
  mocks.provisionDaneel.mockResolvedValue({
    enabled: true,
    agent: { id: "d1", name: "Daneel", status: "idle" },
    codeChangeAssignee: { id: "dev", name: "Developer" },
    reportToAgentId: "d1",
    reportToSource: "daneel",
  });
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("ConfigGuardrailsTab", () => {
  it("shows pending changes, sets the delegation mode and grants Configure Microvac", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(ConfigGuardrailsTab))));
    await vi.waitFor(() => expect(container.textContent).toContain("Builder"));
    await vi.waitFor(() => expect(container.textContent).toContain("plugins.p.disabled"));
    expect(container.textContent).toContain("false → true");
    expect(mocks.confirmations).toHaveBeenCalledWith("pending");

    const select = container.querySelector("select[aria-label='Delegation mode']") as HTMLSelectElement;
    await vi.waitFor(() => expect(select.disabled).toBe(false));
    await act(async () => {
      select.value = "refuse";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(mocks.set).toHaveBeenCalledWith("microvac.delegationMode", "refuse");

    const boxes = container.querySelectorAll("input[type='checkbox']");
    expect((boxes[1] as HTMLInputElement).disabled).toBe(true);
    await act(async () => {
      (boxes[0] as HTMLInputElement).click();
    });
    expect(mocks.setGrant).toHaveBeenCalledWith("a1", true);
  });

  it("adds the company's Daneel and shows its setup", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(ConfigGuardrailsTab))));
    await vi.waitFor(() => expect(container.textContent).toContain("Add Daneel"));
    expect(mocks.daneel).toHaveBeenCalledWith("c1");
    const add = [...container.querySelectorAll("button")].find((b) => b.textContent === "Add Daneel")!;
    await act(async () => add.click());
    expect(mocks.provisionDaneel).toHaveBeenCalledWith("c1");
    await vi.waitFor(() => expect(container.textContent).toContain("Code change issues go to: Developer"));
    expect(container.textContent).toContain("Daneel (default)");
    expect(container.textContent).not.toContain("Add Daneel");
  });

  it("says when the Daneel plugin is not running", async () => {
    mocks.daneel.mockResolvedValue({ enabled: false, agent: null, codeChangeAssignee: null, reportToAgentId: null, reportToSource: null });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(ConfigGuardrailsTab))));
    await vi.waitFor(() => expect(container.textContent).toContain("The Daneel plugin is not in microvac.yml."));
  });
});
