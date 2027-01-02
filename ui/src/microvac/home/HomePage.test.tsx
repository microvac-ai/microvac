// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HomeDashboardResult } from "@paperclipai/shared";
import { HomePage } from "./HomePage";

const companyState = vi.hoisted(() => ({ selectedCompanyId: "c1" as string | null }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/hooks/useResourceMemberships", () => ({
  useResourceMemberships: () => ({ data: undefined }),
  starredResourceIds: () => [],
}));

function baseResult(overrides: Partial<HomeDashboardResult> = {}): HomeDashboardResult {
  return {
    companyId: "c1",
    counts: { pendingDecisions: 3, blockedTasks: 1 },
    groupBy: "project",
    rows: [
      {
        kind: "project",
        id: "p1",
        name: "Alpha",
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
  result: null as HomeDashboardResult | null,
  calls: [] as Array<{ companyId: string; groupBy?: string; since?: string }>,
  visits: [] as string[],
}));

vi.mock("./api", () => ({
  homeDashboardApi: {
    get: (companyId: string, query: { groupBy?: string; since?: string }) => {
      homeApiState.calls.push({ companyId, ...query });
      return Promise.resolve(homeApiState.result);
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
  loadHomeSince: () => "last_visit",
  saveHomeSince: () => {},
  loadHomeDisplayPrefs: () => ({ sortBy: "activity", hideInactive: false, favoritesFirst: true }),
  saveHomeDisplayPrefs: () => {},
}));

const SubjectsProbe = ({ companyId, since, blockedTasks }: { companyId: string; since?: string; blockedTasks?: number }) => (
  <p data-subjects-view="">{`${companyId} ${since} ${blockedTasks}`}</p>
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(ui: ReactElement = <HomePage />) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  flushSync(() => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 15; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
  }
}

describe("the home page (MON-1636)", () => {
  beforeEach(() => {
    companyState.selectedCompanyId = "c1";
    homeApiState.result = baseResult();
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

  it("shows the decisions and blocked counters", async () => {
    await render();
    expect(container.textContent).toContain("3");
    expect(container.textContent).toContain("1");
    expect(container.querySelector('a[href="/decisions"]')).not.toBeNull();
    expect(container.querySelector('a[href="/blocked"]')).not.toBeNull();
  });

  it("renders the progress table grouped by project by default", async () => {
    await render();
    const row = container.querySelector('[data-home-progress-row="p1"]');
    expect(row, container.innerHTML).not.toBeNull();
    expect(row?.textContent).toContain("Alpha");
    expect(row?.textContent).toContain("v1.2.0");
  });

  it("switches the grouping and refetches with the new groupBy", async () => {
    await render();
    const agentToggle = container.querySelector('[data-home-group-by="agent"]') as HTMLButtonElement;
    expect(agentToggle).not.toBeNull();
    await act(async () => agentToggle.click());
    await vi.waitFor(() => expect(homeApiState.calls.some((call) => call.groupBy === "agent")).toBe(true));
  });

  it("switches the period and refetches with the new since", async () => {
    await render();
    const period24h = container.querySelector('[data-home-period="24h"]') as HTMLButtonElement;
    expect(period24h).not.toBeNull();
    await act(async () => period24h.click());
    await vi.waitFor(() => expect(homeApiState.calls.some((call) => call.since === "24h")).toBe(true));
  });

  it("shows the empty state when there are no rows", async () => {
    homeApiState.result = baseResult({ rows: [] });
    await render();
    expect(container.querySelector("[data-home-progress-table]")).toBeNull();
    expect(container.textContent).toContain("Nothing to track yet");
  });

  it("shows a quota alert at 80% usage and can be dismissed", async () => {
    homeApiState.result = baseResult({ quotaAlert: { triggered: true, provider: "Anthropic", usedPercent: 82 } });
    await render();
    const alert = container.querySelector("[data-home-quota-alert]");
    expect(alert, container.innerHTML).not.toBeNull();
    expect(alert?.textContent).toContain("Anthropic");
    expect(alert?.textContent).toContain("82");
    const dismiss = alert?.querySelector("button") as HTMLButtonElement;
    await act(async () => dismiss.click());
    expect(container.querySelector("[data-home-quota-alert]")).toBeNull();
  });

  it("hides the quota alert when not triggered", async () => {
    await render();
    expect(container.querySelector("[data-home-quota-alert]")).toBeNull();
  });

  it("records the visit on unmount so 'since my visit' advances", async () => {
    await render();
    await act(async () => root.unmount());
    await vi.waitFor(() => expect(homeApiState.visits).toContain("c1"));
  });

  it("gives the page to the view by subject, with the period and the blocked tasks but without a count of tasks (ADR 0047)", async () => {
    await render(<HomePage SubjectsView={SubjectsProbe} />);
    await vi.waitFor(() => expect(container.querySelector("[data-subjects-view]")?.textContent).toBe("c1 2026-12-10T00:00:00.000Z 1"));
    expect(container.querySelector('[data-home-group-by="subject"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-home-period="24h"]')).not.toBeNull();
    expect(container.querySelector("#home-since-heading")).toBeNull();
    expect(homeApiState.calls[0]?.groupBy).toBe("project");
  });

  it("opens on the view by subject, whatever the person chose before", async () => {
    localStorage.setItem("microvac.home.groupBy", "project");
    await render(<HomePage SubjectsView={SubjectsProbe} />);
    await act(async () => (container.querySelector('[data-home-group-by="agent"]') as HTMLButtonElement).click());
    expect(container.querySelector("[data-subjects-view]")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(<HomePage SubjectsView={SubjectsProbe} />);
    expect(container.querySelector("[data-subjects-view]")).not.toBeNull();
  });
});
