// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";

const companies = [{ id: "company-a", name: "Alpha", issuePrefix: "ALP", status: "active", brandColor: null }];
const mocks = vi.hoisted(() => ({ noop: () => {} }));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-a", companies }) }));
vi.mock("../context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.noop }) }));
vi.mock("../context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: mocks.noop }) }));
vi.mock("../context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: false }) }));
vi.mock("../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.noop }) }));
vi.mock("../context/DesignSandboxContext", () => ({ useDesignSandbox: () => false }));

import { Issues } from "./Issues";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); localStorage.clear(); });

it.each(["mine", "unread", "recent"])("marks only unread done tasks in the combined %s view", async (view) => {
  const now = new Date().toISOString();
  const issue = (id: string, status: string, isUnreadForMe: boolean) => ({
    id, companyId: "company-a", title: id, identifier: `ALP-${id}`, status, priority: "medium",
    parentId: null, projectId: null, assigneeAgentId: null, assigneeUserId: "user-1", executionWorkspaceId: null,
    createdAt: now, updatedAt: now, lastActivityAt: now, myLastTouchAt: now, isUnreadForMe, labels: [],
  });
  const rows = [issue("done-unread", "done", true), issue("done-read", "done", false), issue("open-unread", "todo", true)];
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "POST") calls.push(url.pathname);
    let body: unknown = [];
    if (url.pathname.endsWith("/inbox/mine")) body = { userId: "user-1", issues: rows, contextIssues: [], failureRuns: [], failureIssueIds: [] };
    else if (url.pathname.endsWith("/issues")) body = rows;
    else if (url.pathname.endsWith("/user-directory")) body = { users: [] };
    else if (method === "POST") body = {};
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(queryKeys.auth.session, { user: { id: "user-1" }, session: { userId: "user-1" } });
  client.setQueryData(queryKeys.workspacePreferences.mine("user-1"), { userId: "user-1", coordinatorWorkspaceEnabled: false });
  client.setQueryData(queryKeys.instance.experimentalSettings, { enableStreamlinedUi: true, enableCombinedInboxTasks: true });
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/ALP/issues?view=${view}`]}><Issues /></MemoryRouter></QueryClientProvider>));
    await vi.waitFor(() => expect(container.querySelector("[data-testid='inbox-mark-done-read']")).not.toBeNull());
    const button = container.querySelector<HTMLButtonElement>("[data-testid='inbox-mark-done-read']")!;
    await act(async () => button.click());
    await vi.waitFor(() => expect(calls).toContain("/api/issues/done-unread/read"));
    expect(calls.filter((path) => path.endsWith("/read"))).toEqual(["/api/issues/done-unread/read"]);
    // Let Inbox's 300 ms fade-out timer fire before teardown removes `window`.
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
  } finally { await act(async () => root.unmount()); client.clear(); }
});
