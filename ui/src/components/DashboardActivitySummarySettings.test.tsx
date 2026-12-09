// @vitest-environment jsdom

import { act as reactAct } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DashboardActivitySummarySettings } from "./DashboardActivitySummarySettings";
import { TooltipProvider } from "./ui/tooltip";

/**
 * MON-1346 — the setting is company-wide (PATCH /companies/:companyId), not
 * per-user or localStorage: these tests assert it reads the company value
 * (disabled, 24h, by default) and writes through `companiesApi.update`.
 */
const companyMock = vi.hoisted(() => ({
  selectedCompanyId: "company-1",
  dashboardActivitySummaryPrefs: undefined as
    | { enabled: boolean; periodHours: number }
    | undefined,
}));

const companiesApiMock = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: companyMock.selectedCompanyId,
    selectedCompany: companyMock.dashboardActivitySummaryPrefs
      ? { dashboardActivitySummaryPrefs: companyMock.dashboardActivitySummaryPrefs }
      : null,
  }),
}));

vi.mock("../api/companies", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/companies")>()),
  companiesApi: {
    ...(await importOriginal<typeof import("../api/companies")>()).companiesApi,
    update: (...args: unknown[]) => companiesApiMock.update(...args),
  },
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  await reactAct(callback);
}

async function renderSettings() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  await act(async () => {
    root?.render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <DashboardActivitySummarySettings />
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });

  return container;
}

afterEach(() => {
  if (root) {
    const r = root;
    reactAct(() => r.unmount());
  }
  container?.remove();
  root = null;
  container = null;
  companyMock.dashboardActivitySummaryPrefs = undefined;
  companiesApiMock.update.mockReset();
});

describe("DashboardActivitySummarySettings (MON-1346)", () => {
  it("defaults to disabled, 24h, when the company has no value saved", async () => {
    const el = await renderSettings();
    const checkbox = el.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    // Disabled by default: the period selector is not rendered.
    expect(el.querySelector("select")).toBeNull();
  });

  it("prefills the period selector from the saved company value when enabled", async () => {
    companyMock.dashboardActivitySummaryPrefs = { enabled: true, periodHours: 168 };
    const el = await renderSettings();
    const checkbox = el.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    const select = el.querySelector("select") as HTMLSelectElement;
    expect(select.value).toBe("168");
  });

  it("writes through companiesApi.update with the company id when the toggle is flipped on", async () => {
    companiesApiMock.update.mockResolvedValue({});
    const el = await renderSettings();
    const checkbox = el.querySelector("input[type=checkbox]") as HTMLInputElement;

    await act(async () => {
      checkbox.click();
    });

    expect(companiesApiMock.update).toHaveBeenCalledWith("company-1", {
      dashboardActivitySummaryPrefs: { enabled: true, periodHours: 24 },
    });
  });

  it("writes the new period through companiesApi.update when the frequency select changes", async () => {
    companyMock.dashboardActivitySummaryPrefs = { enabled: true, periodHours: 24 };
    companiesApiMock.update.mockResolvedValue({});
    const el = await renderSettings();
    const select = el.querySelector("select") as HTMLSelectElement;

    await act(async () => {
      select.value = "72";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(companiesApiMock.update).toHaveBeenCalledWith("company-1", {
      dashboardActivitySummaryPrefs: { enabled: true, periodHours: 72 },
    });
  });
});
