// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarStarredProjects } from "./SidebarStarredProjects";

const harness = vi.hoisted(() => ({
  companies: [
    { id: "company-1", name: "Company One", issuePrefix: "ONE", status: "active" },
    { id: "company-2", name: "Company Two", issuePrefix: "TWO", status: "active" },
    { id: "company-archived", name: "Archived", issuePrefix: "OLD", status: "archived" },
  ],
  selectedCompanyId: "company-1" as string | null,
  allCompaniesMode: true,
  projectLists: new Map<string, unknown[]>(),
  membershipLists: new Map<string, unknown>(),
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    companies: harness.companies,
    selectedCompanyId: harness.selectedCompanyId,
  }),
}));
vi.mock("@/context/SidebarContext", () => ({
  useSidebar: () => ({ isMobile: false, setSidebarOpen: vi.fn() }),
}));
vi.mock("@/microvac/all-companies/mode", () => ({
  useAllCompaniesMode: () => harness.allCompaniesMode,
}));
vi.mock("@/lib/company-projects-query", () => ({
  companyProjectsQuery: (companyId: string) => ({ queryKey: ["projects", companyId] }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueries: ({ queries }: { queries: Array<{ queryKey: string[] }> }) =>
    queries.map(({ queryKey }) => queryKey[0] === "projects"
      ? { data: harness.projectLists.get(queryKey[1]) ?? [], isSuccess: true }
      : {
          data: harness.membershipLists.get(queryKey[1]),
          isSuccess: harness.membershipLists.has(queryKey[1]),
        }),
}));
vi.mock("../hooks/useResourceMemberships", () => ({
  isStarred: (memberships: { starredProjectIds: string[] }, _type: string, id: string) => memberships.starredProjectIds.includes(id),
  starredResourceIds: (memberships: { starredProjectIds: string[] }, _type: string) => memberships.starredProjectIds,
  useResourceMembershipMutation: (companyId: string) => ({
    isPending: false,
    variables: undefined,
    mutate: harness.mutations.get(companyId) ?? vi.fn(),
  }),
}));
vi.mock("./ProjectTile", () => ({ ProjectTile: () => null }));
vi.mock("./StarToggle", () => ({
  StarToggle: ({ resourceName, onToggle }: { resourceName: string; onToggle: () => void }) =>
    createElement("button", { type: "button", onClick: onToggle, "aria-label": `Unstar ${resourceName}` }),
}));
vi.mock("./BudgetSidebarMarker", () => ({ BudgetSidebarMarker: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  harness.selectedCompanyId = "company-1";
  harness.allCompaniesMode = true;
  harness.projectLists = new Map([
    ["company-1", [{ id: "project-1", companyId: "company-1", name: "Alpha", urlKey: "alpha" }]],
    ["company-2", [{ id: "project-2", companyId: "company-2", name: "Beta", urlKey: "beta" }]],
    ["company-archived", [{ id: "project-old", companyId: "company-archived", name: "Old", urlKey: "old" }]],
  ]);
  harness.membershipLists = new Map([
    ["company-1", { starredProjectIds: ["project-1"] }],
    ["company-2", { starredProjectIds: ["project-2"] }],
    ["company-archived", { starredProjectIds: ["project-old"] }],
  ]);
  harness.mutations = new Map([["company-1", vi.fn()], ["company-2", vi.fn()]]);
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

function render() {
  act(() => {
    root = createRoot(container);
    root.render(createElement(MemoryRouter, null, createElement(SidebarStarredProjects)));
  });
}

describe("SidebarStarredProjects in All companies mode", () => {
  it("shows each company's starred projects under that company's route", () => {
    render();
    const companyOneLink = container.querySelector<HTMLAnchorElement>('a[href="/ONE/projects/alpha/issues"]');
    const companyTwoLink = container.querySelector<HTMLAnchorElement>('a[href="/TWO/projects/beta/issues"]');
    expect(companyOneLink).not.toBeNull();
    expect(companyOneLink?.textContent).toContain("Alpha");
    expect(companyTwoLink).not.toBeNull();
    expect(companyTwoLink?.textContent).toContain("Beta");
    expect(container.textContent).not.toContain("Old");
  });

  it("sends unstar to the project’s owning company", () => {
    render();
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Unstar Beta"]')?.click());
    expect(harness.mutations.get("company-2")).toHaveBeenCalledWith({
      resourceType: "project",
      resourceId: "project-2",
      resourceName: "Beta",
      starred: false,
    });
    expect(harness.mutations.get("company-1")).not.toHaveBeenCalled();
  });

  it("keeps the selected-company scope when All companies mode is off", () => {
    harness.allCompaniesMode = false;
    render();
    expect(container.textContent).toContain("Alpha");
    expect(container.textContent).not.toContain("Beta");
  });

  it("still shows other companies' favorites when one company's membership query fails", () => {
    harness.membershipLists.delete("company-2");
    render();
    expect(container.textContent).toContain("Alpha");
    expect(container.textContent).not.toContain("Beta");
  });
});
