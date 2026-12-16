// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Company, HomeDashboardResult } from "@paperclipai/shared";
import { AllCompaniesHomePage } from "./AllCompaniesHomePage";

function company(overrides: Partial<Company> = {}): Company {
  return {
    id: "c1",
    name: "Alpha Co",
    issuePrefix: "ALP",
    status: "active",
    logoUrl: null,
    ...overrides,
  } as Company;
}

const companyState = vi.hoisted(() => ({ companies: [] as Company[] }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/hooks/useResourceMemberships", () => ({
  useResourceMemberships: () => ({ data: undefined }),
  starredResourceIds: () => [],
}));

function baseResult(companyId: string, overrides: Partial<HomeDashboardResult> = {}): HomeDashboardResult {
  return {
    companyId,
    counts: { pendingDecisions: 3, blockedTasks: 1 },
    groupBy: "project",
    rows: [
      {
        kind: "project",
        id: `${companyId}-p1`,
        name: `${companyId} project`,
        delivery: { repoAvailable: true, mergedPrCount7d: 2, latestRelease: { tag: "v1.2.0", publishedAt: "2026-12-10T00:00:00.000Z" }, githubUnavailable: false },
        closed7d: 4,
        open: 5,
        inProgress: 1,
        blocked: 2,
        lastActivityAt: "2026-12-13T00:00:00.000Z",
      },
    ],
    since: "last_visit",
    sinceFrom: "2026-12-10T00:00:00.000Z",
    closedTasksSince: 4,
    lastVisit: { previous: "2026-12-10T00:00:00.000Z" },
    quotaAlert: { triggered: false, provider: null, usedPercent: null },
    ...overrides,
  };
}

const homeApiState = vi.hoisted(() => ({
  resultsByCompany: {} as Record<string, HomeDashboardResult>,
  calls: [] as Array<{ companyId: string; groupBy?: string; since?: string }>,
  visits: [] as string[],
}));

vi.mock("./api", () => ({
  homeDashboardApi: {
    get: (companyId: string, query: { groupBy?: string; since?: string }) => {
      homeApiState.calls.push({ companyId, ...query });
      return Promise.resolve(homeApiState.resultsByCompany[companyId]);
    },
    recordVisit: (companyId: string) => {
      homeApiState.visits.push(companyId);
      return Promise.resolve();
    },
  },
  homeDashboardQueryKeys: {
    get: (companyId: string, query: unknown) => ["microvac", "home-dashboard", companyId, query],
  },
}));

vi.mock("./preferences", () => ({
  loadHomeGroupBy: () => "project",
  saveHomeGroupBy: () => {},
  loadHomeSince: () => "last_visit",
  saveHomeSince: () => {},
  loadHomeDisplayPrefs: () => ({ sortBy: "activity", hideInactive: false, favoritesFirst: true }),
  saveHomeDisplayPrefs: () => {},
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(ui: ReactElement = <AllCompaniesHomePage />) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  flushSync(() => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/ALL-COMPANIES/home"]}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 15; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
  }
}

describe("the All companies home page (MON-1636)", () => {
  beforeEach(() => {
    companyState.companies = [company({ id: "c1", issuePrefix: "ALP" }), company({ id: "c2", name: "Beta Co", issuePrefix: "BET" })];
    homeApiState.resultsByCompany = { c1: baseResult("c1"), c2: baseResult("c2") };
    homeApiState.calls = [];
    homeApiState.visits = [];
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } catch {
      // Already unmounted by the test itself (visit-recording test).
    }
    container.remove();
  });

  it("renders one block per non-archived company", async () => {
    await render();
    expect(container.querySelector('[data-all-companies-home-block="c1"]'), container.innerHTML).not.toBeNull();
    expect(container.querySelector('[data-all-companies-home-block="c2"]')).not.toBeNull();
    expect(container.textContent).toContain("Alpha Co");
    expect(container.textContent).toContain("Beta Co");
  });

  it("excludes archived companies", async () => {
    companyState.companies = [...companyState.companies, company({ id: "c3", name: "Gamma Co", issuePrefix: "GAM", status: "archived" })];
    await render();
    expect(container.querySelector('[data-all-companies-home-block="c3"]')).toBeNull();
  });

  it("applies one shared grouping choice to every company block", async () => {
    await render();
    const agentToggle = container.querySelector('[data-home-group-by="agent"]') as HTMLButtonElement;
    expect(agentToggle).not.toBeNull();
    await act(async () => agentToggle.click());
    await vi.waitFor(() => {
      expect(homeApiState.calls.filter((call) => call.groupBy === "agent").map((call) => call.companyId).sort()).toEqual(["c1", "c2"]);
    });
  });

  it("applies one shared period choice to every company block", async () => {
    await render();
    const period24h = container.querySelector('[data-home-period="24h"]') as HTMLButtonElement;
    await act(async () => period24h.click());
    await vi.waitFor(() => {
      expect(homeApiState.calls.filter((call) => call.since === "24h").map((call) => call.companyId).sort()).toEqual(["c1", "c2"]);
    });
  });

  it("shows a quota alert within the block of the company that triggered it", async () => {
    homeApiState.resultsByCompany.c2 = baseResult("c2", { quotaAlert: { triggered: true, provider: "Anthropic", usedPercent: 82 } });
    await render();
    const block1 = container.querySelector('[data-all-companies-home-block="c1"]');
    const block2 = container.querySelector('[data-all-companies-home-block="c2"]');
    expect(block1?.querySelector("[data-home-quota-alert]")).toBeNull();
    expect(block2?.querySelector("[data-home-quota-alert]")?.textContent, block2?.innerHTML).toContain("Anthropic");
  });

  it("shows the empty state when there are no active companies", async () => {
    companyState.companies = [];
    await render();
    expect(container.querySelector("[data-all-companies-home-block]")).toBeNull();
  });

  it("records the visit of every rendered company on unmount", async () => {
    await render();
    await act(async () => root.unmount());
    await vi.waitFor(() => {
      expect(homeApiState.visits.sort()).toEqual(["c1", "c2"]);
    });
  });
});
