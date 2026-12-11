// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";

/*
 * The All companies Inbox is the real Inbox reading two companies through the
 * API: no data is seeded in another company's cache. Each read names its
 * company in the URL, so these tests prove aggregation, partial failure,
 * refusal and that actions reach the company that owns the row.
 */

const companies = [
  { id: "company-a", name: "Alpha", issuePrefix: "ALP", status: "active", brandColor: null },
  { id: "company-b", name: "Beta", issuePrefix: "BET", status: "active", brandColor: null },
  { id: "company-c", name: "Gamma", issuePrefix: "GAM", status: "archived", brandColor: null },
];

const mocks = vi.hoisted(() => ({ noop: () => {} }));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-a", companies }) }));
vi.mock("../context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.noop }) }));
vi.mock("../context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: mocks.noop }) }));
vi.mock("../context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: false }) }));
vi.mock("../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.noop }) }));
vi.mock("../hooks/useStreamlinedUiEnabled", () => ({ useStreamlinedUiEnabled: () => ({ enabled: true }) }));

import { AllCompaniesInboxPage } from "../microvac/all-companies/pages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const now = new Date().toISOString();

function issue(companyId: string, id: string, title: string) {
  return {
    id, companyId, title, identifier: `${id.toUpperCase()}-1`, status: "todo", priority: "medium",
    parentId: null, projectId: null, assigneeAgentId: null, assigneeUserId: null, executionWorkspaceId: null,
    createdAt: now, updatedAt: now, lastActivityAt: now, myLastTouchAt: now, isUnreadForMe: true, labels: [],
  };
}

function approval(companyId: string, id: string) {
  return {
    id, companyId, type: "hire_agent", status: "pending", payload: { name: `${companyId} hire` },
    requestedByAgentId: null, requestedByUserId: null, decisionNote: null, decidedByUserId: null,
    decidedAt: null, createdAt: now, updatedAt: now,
  };
}

function joinRequest(companyId: string) {
  return {
    id: `${companyId}-join`, companyId, requestType: "agent", agentName: `${companyId} agent`,
    status: "pending_approval", requestIp: "127.0.0.1", createdAt: now, updatedAt: now,
  };
}

type Answer = { status: number; body: unknown };

/** A fake API: each company answers its own reads; `override` changes one company's answer. */
function blockedIssue(companyId: string) {
  return {
    ...issue(companyId, `${companyId}-blocked`, `${companyId} blocked task`),
    identifier: companyId === "company-b" ? "BET-1" : "ALP-1",
    status: "blocked",
    blockedInboxAttention: {
      kind: "blocked", state: "blocked_chain_stalled", reason: "blocked_chain_stalled", severity: "high",
      stoppedSinceAt: now,
      owner: { type: "user", userId: `${companyId}-owner`, label: `${companyId} owner` },
      action: { kind: "review", label: "Review blocked work", detail: null },
      sourceIssue: null, leafIssue: null, recoveryIssue: null,
      approvalId: null, interactionId: null, sampleIssueIdentifier: null,
      redaction: { externalDetailsRedacted: false, secretFieldsOmitted: true },
    },
  };
}

function stubApi(override: (companyId: string, resource: string, params: URLSearchParams) => Answer | null = () => null) {
  const calls: { method: string; path: string }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path: url.pathname });
    const json = (answer: Answer) => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } });
    const companyRead = url.pathname.match(/^\/api\/companies\/([^/]+)\/(.+)$/);
    if (companyRead) {
      const [, companyId, resource] = companyRead;
      const forced = override(companyId!, resource!, url.searchParams);
      if (forced) return json(forced);
      if (resource === "issues") {
        if (url.searchParams.get("attention") === "blocked") {
          return json({ status: 200, body: companyId === "company-b" ? [blockedIssue(companyId!)] : [] });
        }
        return json({ status: 200, body: [issue(companyId!, `${companyId}-task`, `${companyId} task`)] });
      }
      if (resource === "approvals") return json({ status: 200, body: [approval(companyId!, `${companyId}-approval`)] });
      if (resource === "join-requests") return json({ status: 200, body: [joinRequest(companyId!)] });
      if (resource === "user-directory") return json({ status: 200, body: { users: [] } });
      return json({ status: 200, body: [] });
    }
    if (method === "POST") return json({ status: 200, body: {} });
    return json({ status: 200, body: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

async function renderAllCompaniesInbox(path = "/ALL-COMPANIES/inbox/recent") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(queryKeys.instance.experimentalSettings, {});
  client.setQueryData(queryKeys.auth.session, { user: { id: "user-1" }, session: { userId: "user-1" } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <AllCompaniesInboxPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return {
    container, client, invalidate,
    unmount: async () => { await act(async () => root.unmount()); client.clear(); },
  };
}

it("lists the rows of every accessible company in one Inbox, each with its company", async () => {
  const calls = stubApi();
  const view = await renderAllCompaniesInbox();
  try {
    await vi.waitFor(() => {
      expect(view.container.textContent).toContain("company-a task");
      expect(view.container.textContent).toContain("company-b task");
    });
    // One real Inbox: its tabs, no second listing.
    expect(view.container.querySelectorAll("[data-inbox-group-by='company']")).toHaveLength(0);
    expect(view.container.textContent).toContain("ALP");
    expect(view.container.textContent).toContain("BET");
    const betaLink = [...view.container.querySelectorAll("a")].find((link) => link.textContent?.includes("company-b task"));
    expect(betaLink?.getAttribute("href")).toBe("/BET/issues/COMPANY-B-TASK-1");
    // Each read went to its own company; the archived company is not read.
    const issueReads = calls.filter((call) => call.method === "GET" && call.path.endsWith("/issues"));
    expect(issueReads.map((call) => call.path).sort()).toEqual(expect.arrayContaining([
      "/api/companies/company-a/issues",
      "/api/companies/company-b/issues",
    ]));
    expect(calls.some((call) => call.path.startsWith("/api/companies/company-c/"))).toBe(false);
    // Each company's rows live in that company's cache.
    const cachedA = view.client.getQueriesData<{ companyId: string }[]>({ queryKey: queryKeys.issues.listTouchedByMe("company-a") });
    expect(cachedA.flatMap(([, rows]) => rows ?? []).every((row) => row.companyId === "company-a")).toBe(true);
  } finally { await view.unmount(); }
});

it("paginates blocked tasks independently of the first 200-row company page", async () => {
  // Generating and rendering 200 rows is slow under full-suite parallelism;
  // the default 5s budget is tight even though the behavior itself is fast.
  const offsets: number[] = [];
  stubApi((companyId, resource, params) => {
    if (companyId !== "company-b" || resource !== "issues" || params.get("attention") !== "blocked") return null;
    const offset = Number(params.get("offset") ?? 0);
    offsets.push(offset);
    const rows = Array.from({ length: offset === 0 ? 200 : 1 }, (_, index) => {
      const taskNumber = offset + index + 1;
      return {
        ...blockedIssue("company-b"),
        id: `company-b-blocked-${taskNumber}`,
        identifier: `BET-${taskNumber}`,
        title: `company-b blocked task ${taskNumber}`,
      };
    });
    return { status: 200, body: rows };
  });
  const view = await renderAllCompaniesInbox("/ALL-COMPANIES/inbox/blocked");
  try {
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-b blocked task 200"));
    const loadMore = [...view.container.querySelectorAll("button")].find((button) => /load more/i.test(button.textContent ?? ""));
    expect(loadMore).toBeDefined();
    await act(async () => { loadMore!.click(); });
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-b blocked task 201"));
    expect(offsets).toContain(200);
  } finally { await view.unmount(); }
}, 15000);

it("shows a blocked-inbox partial failure while preserving answered companies", async () => {
  stubApi((companyId, resource, params) => companyId === "company-b" && resource === "issues" && params.get("attention") === "blocked"
    ? { status: 500, body: { error: "Boom" } }
    : null);
  const view = await renderAllCompaniesInbox("/ALL-COMPANIES/inbox/blocked");
  try {
    await vi.waitFor(() => expect(view.container.querySelector("[data-testid='blocked-inbox-partial-error']")).not.toBeNull());
    expect(view.container.textContent).toContain("company-b");
    expect(view.container.querySelector("[data-testid='blocked-inbox-empty']")).not.toBeNull();
  } finally { await view.unmount(); }
});

it("shows the blocked row's company badge and links to company B from company A's selection", async () => {
  stubApi();
  const view = await renderAllCompaniesInbox("/ALL-COMPANIES/inbox/blocked");
  try {
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-b blocked task"));
    const taskLink = await vi.waitFor(() => {
      const found = [...view.container.querySelectorAll<HTMLAnchorElement>("a[data-inbox-issue-link]")]
        .find((link) => link.getAttribute("href") === "/BET/issues/BET-1");
      expect(found).toBeDefined();
      return found!;
    });
    expect(taskLink.closest("[data-issue-id='company-b-blocked']")).not.toBeNull();
    expect(view.container.querySelector("[data-company-chip='BET']")).not.toBeNull();
    expect(view.container.querySelector("[data-company-chip='ALP']")).toBeNull();
  } finally { await view.unmount(); }
});

it.each([
  ["fails", 500],
  ["refuses", 403],
] as const)("keeps company A's rows and names company B when B %s its read", async (_label, status) => {
  stubApi((companyId, resource) => companyId === "company-b" && resource === "issues"
    ? { status, body: { error: status === 403 ? "Forbidden" : "Boom" } }
    : null);
  const view = await renderAllCompaniesInbox();
  try {
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-a task"));
    await vi.waitFor(() => {
      const notice = view.container.querySelector("[data-testid='inbox-unread-companies']");
      expect(notice?.textContent).toContain("Beta");
      expect(notice?.textContent).not.toContain("Alpha");
    });
    expect(view.container.textContent).not.toContain("company-b task");
  } finally { await view.unmount(); }
});

it.each(["Approve", "Reject"] as const)("%s on company B's approval calls B's approval and invalidates B only", async (action) => {
  const calls = stubApi((companyId, resource) =>
    (resource === "approvals" && companyId === "company-a") || resource === "join-requests" ? { status: 200, body: [] } : null);
  const view = await renderAllCompaniesInbox();
  try {
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-b task"));
    const button = await vi.waitFor(() => {
      const found = [...view.container.querySelectorAll("button")].find((item) => item.textContent?.trim() === action);
      expect(found).toBeDefined();
      return found!;
    });
    await act(async () => { button.click(); });
    const verb = action === "Approve" ? "approve" : "reject";
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "POST", path: `/api/approvals/company-b-approval/${verb}` }));
    await vi.waitFor(() => expect(view.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.approvals.list("company-b") }));
    expect(view.invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.approvals.list("company-a") });
  } finally { await view.unmount(); }
});

it.each(["Approve", "Reject"] as const)("%s on company B's join request calls B and invalidates B only", async (action) => {
  const calls = stubApi((companyId, resource) =>
    resource === "approvals" || (resource === "join-requests" && companyId === "company-a") ? { status: 200, body: [] } : null);
  const view = await renderAllCompaniesInbox();
  try {
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-b agent"));
    const button = [...view.container.querySelectorAll("button")].find((item) => item.textContent?.trim() === action);
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
    const verb = action === "Approve" ? "approve" : "reject";
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "POST", path: `/api/companies/company-b/join-requests/company-b-join/${verb}` }));
    await vi.waitFor(() => expect(view.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.access.joinRequests("company-b") }));
    expect(view.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.sidebarBadges("company-b") });
    expect(view.invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.access.joinRequests("company-a") });
  } finally { await view.unmount(); }
});

it("dismissing company B's failed run records the dismissal in company B", async () => {
  const failedRun = {
    id: "company-b-run", companyId: "company-b", agentId: "agent-b", status: "failed", invocationSource: "on_demand",
    triggerDetail: null, error: "company-b run failed", errorCode: null, contextSnapshot: null, issueId: null,
    startedAt: now, finishedAt: now, createdAt: now, updatedAt: now,
  };
  const calls = stubApi((companyId, resource) => {
    if (resource === "approvals" || resource === "join-requests") return { status: 200, body: [] };
    if (resource.startsWith("heartbeat-runs") && companyId === "company-b") return { status: 200, body: [failedRun] };
    return null;
  });
  const view = await renderAllCompaniesInbox();
  try {
    await vi.waitFor(() => expect(view.container.textContent).toContain("company-b run failed"));
    const dismiss = view.container.querySelector<HTMLButtonElement>("button[aria-label='Dismiss']");
    expect(dismiss).not.toBeNull();
    await act(async () => { dismiss!.click(); });
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "POST", path: "/api/companies/company-b/inbox-dismissals" }));
    expect(calls).not.toContainEqual({ method: "POST", path: "/api/companies/company-a/inbox-dismissals" });
  } finally { await view.unmount(); }
});
