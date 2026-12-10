// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { Context } from "@deepseek-ai/cordis";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { AttentionItem, Company, CompactIssue } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BreadcrumbProvider } from "@/context/BreadcrumbContext";
import { PageSlot } from "@/microvac/pages/PageSlot";
import { PageRegistry } from "@/microvac/pages/registry";
import { AllCompaniesDecisionsPage, AllCompaniesInboxPage, AllCompaniesIssuesPage } from "./pages";
import type { AllCompaniesIssueFilters } from "./api";

const monolith = { id: "c1", name: "Monolith", issuePrefix: "MON", status: "active", logoUrl: null } as Company;
const engawa = { id: "c2", name: "Engawa", issuePrefix: "ENG", status: "active", logoUrl: null } as Company;

const companyState = vi.hoisted(() => ({
  companies: [] as Company[],
  selectedCompanyId: null as string | null,
  setSelectedCompanyId: () => {},
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => companyState,
}));

const decisionsState = vi.hoisted(() => ({ items: [] as AttentionItem[] }));
const issuesState = vi.hoisted(() => ({ items: [] as CompactIssue[], calls: [] as AllCompaniesIssueFilters[] }));

vi.mock("@/components/IssueRow", () => ({ IssueRow: ({ issue }: { issue: CompactIssue }) => <div data-issue-id={issue.id}>{issue.title}</div> }));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    allCompaniesApi: {
      ...actual.allCompaniesApi,
      decisions: () => Promise.resolve({ items: decisionsState.items, nextOffset: null }),
      issues: (filters: AllCompaniesIssueFilters) => {
        issuesState.calls.push(filters);
        return Promise.resolve({ items: issuesState.items, nextOffset: null });
      },
    },
  };
});

function item(id: string, companyId: string, title: string, project?: { id: string; name: string } | null): AttentionItem {
  return {
    id,
    companyId,
    whyNow: `why-${id}`,
    subject: { kind: "issue", title, identifier: id, href: null },
    project: project ?? null,
  } as unknown as AttentionItem;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function render(ui: ReactElement = <AllCompaniesDecisionsPage />) {
  const client = new QueryClient();
  flushSync(() => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BreadcrumbProvider>
            {ui}
          </BreadcrumbProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 5; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
  }
}

describe("the all-companies decisions page grouping", () => {
  beforeEach(() => {
    companyState.companies = [monolith, engawa];
    decisionsState.items = [
      item("MON-1", "c1", "Monolith decision", { id: "p1", name: "Alpha" }),
      item("ENG-9", "c2", "Engawa decision", { id: "p2", name: "Beta" }),
    ];
    issuesState.items = [];
    issuesState.calls = [];
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("renders the decisions page slot in All companies mode when a plugin provides it", async () => {
    const ctx = new Context();
    const registry = await ctx.plugin(PageRegistry);
    function NativeDecisions() {
      return <p data-native-decisions="">native decisions</p>;
    }
    await act(async () => void ctx.pages.provide("decisions", { id: "decisions-native", component: NativeDecisions }));
    try {
      await render();
      expect(container.querySelector("[data-native-decisions]")?.textContent).toBe("native decisions");
    } finally {
      await act(async () => void (await registry.dispose()));
    }
  });

  it("lists every company's decisions flat by default", async () => {
    await render();
    expect(container.querySelectorAll("[data-decision-row]").length).toBe(2);
    expect(container.querySelector("[data-decision-group-company]")).toBeNull();
  });

  it("groups decisions by company once the toggle is selected", async () => {
    await render();
    const toggle = container.querySelector('[data-decisions-group-by="company"]');
    expect(toggle).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    const groups = container.querySelectorAll("[data-decision-group-company]");
    expect(groups.length).toBe(2);
    expect([...groups].map((group) => group.getAttribute("data-decision-group-company")).sort()).toEqual(["ENG", "MON"]);
  });

  it("groups decisions by project once the toggle is selected", async () => {
    decisionsState.items = [
      item("MON-1", "c1", "Monolith decision", { id: "p1", name: "Alpha" }),
      item("ENG-9", "c2", "Engawa decision in same project", { id: "p1", name: "Alpha" }),
      item("MON-2", "c1", "Monolith decision without a project", null),
    ];
    await render();
    const toggle = container.querySelector('[data-decisions-group-by="project"]');
    expect(toggle).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    const groups = container.querySelectorAll("[data-decision-group]");
    expect(groups.length).toBe(2);
    const alphaGroup = [...groups].find((group) => group.textContent?.includes("Alpha"));
    expect(alphaGroup?.querySelectorAll("[data-decision-row]").length).toBe(2);
    expect(alphaGroup?.querySelector("[data-decision-group-company]")).toBeNull();
  });

  it("answers a decision in place without leaving the page", async () => {
    await render();
    expect(container.querySelector('[data-decision-row-answer="MON-1"]')).toBeNull();
    const toggle = container.querySelector('[data-decision-row-toggle="MON-1"]');
    expect(toggle).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    expect(container.querySelector('[data-decision-row-answer="MON-1"]')).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    expect(container.querySelector('[data-decision-row-answer="MON-1"]')).toBeNull();
  });
});

describe("the all-companies inbox", () => {
  beforeEach(() => {
    companyState.companies = [monolith, engawa];
    issuesState.items = [];
    issuesState.calls = [];
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("offers grouping by company while preserving the inbox query", async () => {
    issuesState.items = [
      { id: "a", companyId: "c1", title: "First" } as CompactIssue,
      { id: "b", companyId: "c2", title: "Second" } as CompactIssue,
      { id: "c", companyId: "c1", title: "Third" } as CompactIssue,
    ];
    await render(<AllCompaniesInboxPage />);
    expect(issuesState.calls.at(-1)?.touchedByUserId).toBe("me");
    expect(container.querySelectorAll("[data-inbox-group-company]")).toHaveLength(0);
    const toggle = container.querySelector('[data-inbox-group-by="company"]') as HTMLButtonElement;
    flushSync(() => toggle.click());
    expect([...container.querySelectorAll('[data-inbox-group-company="c1"] [data-issue-id]')].map((row) => row.getAttribute("data-issue-id"))).toEqual(["a", "c"]);
    expect(container.querySelector('[data-inbox-group-company="c2"] [data-issue-id="b"]')).not.toBeNull();
  });
});

describe("the all-companies tasks page view switch", () => {
  beforeEach(() => {
    companyState.companies = [monolith, engawa];
    issuesState.items = [];
    issuesState.calls = [];
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("reads the plain issue list by default, no attention filter", async () => {
    await render(<AllCompaniesIssuesPage />);
    expect(issuesState.calls.at(-1)?.attention).toBeUndefined();
    expect(container.querySelector('[data-tasks-view="all"][aria-pressed="true"]')).not.toBeNull();
  });

  it("forwards attention=blocked to every company once Bloqués is selected", async () => {
    await render(<AllCompaniesIssuesPage />);
    const toggle = container.querySelector('[data-tasks-view="blocked"]');
    expect(toggle).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
    expect(issuesState.calls.at(-1)?.attention).toBe("blocked");
    expect(container.querySelector('[data-tasks-view="blocked"][aria-pressed="true"]')).not.toBeNull();
  });
});
