// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";

const mocks = vi.hoisted(() => ({ approve: vi.fn(async () => ({})), reject: vi.fn(async () => ({})), noop: () => {} }));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-a" }) }));
vi.mock("../context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.noop }) }));
vi.mock("../context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: mocks.noop }) }));
vi.mock("../context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: false }) }));
vi.mock("../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.noop }) }));
vi.mock("../hooks/useStreamlinedUiEnabled", () => ({ useStreamlinedUiEnabled: () => ({ enabled: true }) }));
vi.mock("../api/access", () => ({ accessApi: { listJoinRequests: async () => [], approveJoinRequest: mocks.approve, rejectJoinRequest: mocks.reject, listUserDirectory: async () => ({ users: [] }) } }));

import { Inbox } from "./Inbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it.each(["Approve", "Reject"] as const)("%s targets company B and invalidates B while A is selected", async (action) => {
  mocks.approve.mockClear();
  mocks.reject.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(queryKeys.instance.experimentalSettings, {});
  client.setQueryData(queryKeys.auth.session, { user: { id: "user-1" }, session: { userId: "user-1" } });
  client.setQueryData(queryKeys.access.joinRequests("company-a"), [{ id: "request-b", companyId: "company-b", requestType: "agent", agentName: "B agent", status: "pending_approval", requestIp: "127.0.0.1", createdAt: new Date().toISOString() }]);
  client.setQueryData(queryKeys.approvals.list("company-a"), []);
  client.setQueryData(queryKeys.agents.list("company-a"), []);
  client.setQueryData(queryKeys.projects.list("company-a", { includeArchived: true }), []);
  client.setQueryData(queryKeys.issues.labels("company-a"), []);
  client.setQueryData(queryKeys.access.joinRequests("company-b"), []);
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/inbox/recent"]}><Inbox tab="recent" /></MemoryRouter></QueryClientProvider>); });
    await vi.waitFor(() => expect(container.textContent).toContain("B agent"));
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === action);
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
    const mutation = action === "Approve" ? mocks.approve : mocks.reject;
    await vi.waitFor(() => expect(mutation).toHaveBeenCalledWith("company-b", "request-b"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.access.joinRequests("company-b") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.sidebarBadges("company-b") });
    if (action === "Approve") expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.agents.list("company-b") });
  } finally { await act(async () => root.unmount()); client.clear(); }
});
