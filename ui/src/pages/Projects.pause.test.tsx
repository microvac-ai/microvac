// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { Projects } from "./Projects";

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "c1" }) }));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewProject: vi.fn() }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/hooks/useCoordinatorWorkspaceEnabled", () => ({ useCoordinatorWorkspaceEnabled: () => ({ enabled: true, loaded: true, userId: "u1" }) }));
vi.mock("@/hooks/usePinnedNavigation", () => ({ usePinnedNavigation: () => ({ canPin: false }), projectPinKey: () => "pin" }));
vi.mock("@/hooks/useResourceMemberships", () => ({ useResourceMemberships: () => ({ data: [] }), useResourceMembershipMutation: () => ({}), resourceMembershipState: () => "joined", isStarred: () => false }));
vi.mock("@/lib/router", () => ({ Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a> }));
vi.mock("@/lib/company-projects-query", () => ({ companyProjectsQuery: () => ({ queryKey: ["projects"], staleTime: Infinity, queryFn: async () => [] }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Projects list", () => {
  it("shows a pause marker on the paused project without changing its lifecycle status", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const projects = [
      { id: "1", name: "Paused", urlKey: "paused", status: "in_progress", pausedAt: "2026-12-01", pauseReason: "manual", resumeAt: null, pauseNote: null },
      { id: "2", name: "Active", urlKey: "active", status: "in_progress", pausedAt: null, pauseReason: null, resumeAt: null, pauseNote: null },
      { id: "3", name: "Snoozed", urlKey: "snoozed", status: "planned", pausedAt: "2026-12-01", pauseReason: "manual", resumeAt: "2027-06-01T12:00:00Z", pauseNote: null },
      { id: "4", name: "Budget", urlKey: "budget", status: "planned", pausedAt: "2026-12-01", pauseReason: "budget", resumeAt: null, pauseNote: null },
    ];
    await client.prefetchQuery({ queryKey: ["projects"], queryFn: async () => projects, staleTime: Infinity });
    await act(async () => root.render(<QueryClientProvider client={client}><Projects /></QueryClientProvider>));
    const paused = [...container.querySelectorAll("a")].find((row) => row.getAttribute("href")?.includes("paused"));
    const active = [...container.querySelectorAll("a")].find((row) => row.textContent?.includes("Active"));
    const snoozed = [...container.querySelectorAll("a")].find((row) => row.getAttribute("href")?.includes("snoozed"));
    const budget = [...container.querySelectorAll("a")].find((row) => row.textContent?.includes("Budget"));
    expect(paused).toBeDefined();
    expect(active).toBeDefined();
    expect(snoozed).toBeDefined();
    expect(budget).toBeDefined();
    expect(paused?.querySelector('[data-project-pause="paused"]')).not.toBeNull();
    expect(paused?.textContent).toContain("in progress");
    expect(snoozed?.querySelector('[data-project-pause="snoozed"]')).not.toBeNull();
    expect(active?.querySelector("[data-project-pause]")).toBeNull();
    expect(budget?.querySelector("[data-project-pause]")).toBeNull();
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
});
