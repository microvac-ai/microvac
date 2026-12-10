// @vitest-environment jsdom

import { act as reactAct } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DecisionTypeColorSettings } from "./DecisionTypeColorSettings";
import { TooltipProvider } from "./ui/tooltip";

/**
 * MON-1244 — the setting is company-wide (PATCH /companies/:companyId), not
 * localStorage: these tests assert it reads the company value (or the
 * recommended defaults when unset) and writes through `companiesApi.update`.
 */
const companyMock = vi.hoisted(() => ({
  selectedCompanyId: "company-1",
  decisionTypeColorPrefs: undefined as
    | { enabled: boolean; colors: Record<string, string> }
    | undefined,
}));

const companiesApiMock = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("@/context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: companyMock.selectedCompanyId,
    selectedCompany: companyMock.decisionTypeColorPrefs
      ? { decisionTypeColorPrefs: companyMock.decisionTypeColorPrefs }
      : null,
  }),
}));

vi.mock("@/api/companies", async (importOriginal) => ({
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
          <DecisionTypeColorSettings />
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
  companyMock.decisionTypeColorPrefs = undefined;
  companiesApiMock.update.mockReset();
});

describe("DecisionTypeColorSettings (MON-1244)", () => {
  it("defaults to the 3 recommended colours, enabled, when the company has no value saved (MON-1336)", async () => {
    const el = await renderSettings();
    const checkbox = el.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    // Enabled by default: the per-type colour pickers are rendered.
    const selects = Array.from(el.querySelectorAll("select")) as HTMLSelectElement[];
    // MON-1410 round 5: grill_question's recommended default moved to cyan.
    expect(selects.map((s) => s.value)).toEqual(["cyan", "amber", "violet"]);
  });

  it("prefills the colour pickers from the saved company value when enabled", async () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "red", gate_confirmation: "green", artifact_validation: "neutral" },
    };
    const el = await renderSettings();
    const selects = Array.from(el.querySelectorAll("select")) as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual(["red", "green", "neutral"]);
  });

  it("writes through companiesApi.update with the company id when the toggle is flipped off from the default", async () => {
    companiesApiMock.update.mockResolvedValue({});
    const el = await renderSettings();
    const checkbox = el.querySelector("input[type=checkbox]") as HTMLInputElement;

    await act(async () => {
      checkbox.click();
    });

    expect(companiesApiMock.update).toHaveBeenCalledWith(
      "company-1",
      {
        decisionTypeColorPrefs: {
          enabled: false,
          colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
        },
      },
    );
  });
});
