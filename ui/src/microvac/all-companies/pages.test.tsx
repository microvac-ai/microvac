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
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageSlot } from "@/microvac/pages/PageSlot";
import { PageRegistry } from "@/microvac/pages/registry";
import { AllCompaniesDecisionsPage, AllCompaniesInboxPage, AllCompaniesTasksRoute } from "./pages";

import type { AllCompaniesIssueFilters } from "./api";
import { queryKeys } from "@/lib/queryKeys";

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
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: () => {} }) }));
vi.mock("@/hooks/useResolvedViewerId", () => ({ useResolvedViewerId: () => ({ userId: "user-1", loaded: true }) }));
vi.mock("@/hooks/useCoordinatorWorkspaceEnabled", () => ({ useCoordinatorWorkspaceEnabled: () => ({ userId: "user-1", loaded: true }) }));
vi.mock("@/hooks/useTaskArchiveAction", () => ({ useTaskArchiveAction: () => () => undefined }));
vi.mock("@/hooks/useIssueRowDetails", () => ({ useIssueRowDetails: () => ({ enrichIssueRow: (issue: unknown) => issue, error: null, retry: () => Promise.resolve() }) }));
vi.mock("@/hooks/useWarmTaskDetailCode", () => ({ useWarmTaskDetailCode: () => undefined }));
vi.mock("@/hooks/useTaskCancellation", () => ({ TaskCancellationDismissedError: class TaskCancellationDismissedError extends Error {}, useTaskCancellation: () => (id: string) => {
  nativeTasks.cancellations.push(id);
  return Promise.resolve();
} }));

const realComponents = vi.hoisted(() => ({ enabled: false }));
const decisionsState = vi.hoisted(() => ({ items: [] as AttentionItem[], failedCompanies: [] as { id: string; name: string; issuePrefix: string }[] }));
const issuesState = vi.hoisted(() => ({ items: [] as CompactIssue[], calls: [] as AllCompaniesIssueFilters[] }));

vi.mock("@/components/IssueRow", () => ({ IssueRow: ({ issue }: { issue: CompactIssue }) => <div data-issue-id={issue.id}>{issue.title}</div> }));
vi.mock("@/components/TaskListToolbar", async () => {
  const actual = await vi.importActual<typeof import("@/components/TaskListToolbar")>("@/components/TaskListToolbar");
  return { TaskListToolbar: (props: Parameters<typeof actual.TaskListToolbar>[0]) => realComponents.enabled ? <actual.TaskListToolbar {...props} /> : <div data-native-task-toolbar="" data-native-filter-options={`${props.filters.agents?.length}:${props.filters.projects?.length}:${props.filters.labels?.length}`}><button type="button" onClick={() => props.onLayoutChange("board")}>Board layout</button></div> };
});
vi.mock("@/components/KanbanBoard", () => ({ KanbanBoard: ({ issues, onUpdateIssue }: { issues: CompactIssue[]; onUpdateIssue: (id: string, data: Record<string, unknown>) => void }) => <div data-native-task-board="">{issues.map(issue => <span key={issue.id}><button type="button" data-update-task={issue.id} onClick={() => onUpdateIssue(issue.id, { status: "in_progress" })}>{issue.title}</button><button type="button" data-cancel-task={issue.id} onClick={() => onUpdateIssue(issue.id, { status: "cancelled" })}>Cancel {issue.title}</button></span>)}</div> }));
vi.mock("@/components/TaskList", async () => {
  const actual = await vi.importActual<typeof import("@/components/TaskList")>("@/components/TaskList");
  return { ...actual, TaskList: (props: Parameters<typeof actual.TaskList>[0]) => realComponents.enabled ? <actual.TaskList {...props} /> : <div data-native-task-list="">{props.items.map(({ issue }) => <a key={issue.id} href={props.getIssueHref?.(issue)} data-native-task="" data-project-name={issue.project?.name}>{issue.title}</a>)}</div> };
});
// The real Inbox is covered by `pages/Inbox.all-companies.test.tsx`; here it shows the companies it reads.
vi.mock("@/pages/Inbox", async () => {
  const { useInboxCompanyScope } = await import("@/hooks/useInboxCompanyScope");
  return {
    Inbox: () => {
      const scope = useInboxCompanyScope("selected-company");
      return <div data-inbox-companies={scope.companyIds.join(",")} data-inbox-multi-company={String(scope.multiCompany)} />;
    },
  };
});

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    allCompaniesApi: {
      ...actual.allCompaniesApi,
      decisions: () => Promise.resolve({ items: decisionsState.items, failedCompanies: decisionsState.failedCompanies, nextOffset: null }),
      issues: (filters: AllCompaniesIssueFilters) => {
        issuesState.calls.push(filters);
        return Promise.resolve({ items: issuesState.items, nextOffset: null });
      },
    },
  };
});

const nativeTasks = vi.hoisted(() => ({
  calls: [] as Array<{ companyId: string; filters: Record<string, unknown> }>,
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>,
  cancellations: [] as string[],
  rows: new Map<string, CompactIssue[]>(),
  failedCompanies: new Set<string>(),
}));
vi.mock("@/api/issues", () => ({ issuesApi: {
  listCompact: (companyId: string, filters: Record<string, unknown>) => {
    nativeTasks.calls.push({ companyId, filters });
    if (nativeTasks.failedCompanies.has(companyId)) return Promise.reject(new Error("denied"));
    const rows = nativeTasks.rows.get(companyId) ?? [];
    const offset = Number(filters.offset ?? 0);
    const limit = Number(filters.limit ?? rows.length);
    return Promise.resolve(rows.slice(offset, offset + limit));
  },
  listLabels: () => Promise.resolve([{ id: "label-a", name: "label" }]),
  update: (id: string, data: Record<string, unknown>) => {
    nativeTasks.updates.push({ id, data });
    return Promise.resolve({ id, ...data });
  },
} }));
vi.mock("@/api/agents", () => ({ agentsApi: { list: (companyId: string) => Promise.resolve([{ id: `${companyId}-agent`, companyId, name: "Agent" }]) } }));
vi.mock("@/api/projects", () => ({ projectsApi: { list: (companyId: string) => Promise.resolve([{ id: "shared-project", companyId, name: `${companyId} project` }]) } }));
vi.mock("@/api/access", () => ({ accessApi: { listUserDirectory: () => Promise.resolve({ users: [] }) } }));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { liveRunsForCompany: () => Promise.resolve([]) } }));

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

async function render(ui: ReactElement = <AllCompaniesDecisionsPage />, initialEntries: string[] = ["/"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  flushSync(() => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={initialEntries}>
          <BreadcrumbProvider>
            <TooltipProvider>
              {ui}
            </TooltipProvider>
          </BreadcrumbProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 15; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
  }
  return { client, invalidate };
}

describe("the all-companies decisions page grouping", () => {
  beforeEach(() => {
    companyState.companies = [monolith, engawa];
    decisionsState.failedCompanies = [];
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

  it("shows healthy decisions and identifies failed companies in the fallback", async () => {
    decisionsState.items = [item("ENG-9", "c2", "Engawa decision")];
    decisionsState.failedCompanies = [{ id: "c1", name: "Monolith", issuePrefix: "MON" }];
    await render();
    expect(container.textContent).toContain("Engawa decision");
    expect(container.querySelector("[role='alert']")?.textContent).toContain("Monolith (MON)");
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

  it("renders the real Inbox over every accessible company, without a second listing", async () => {
    companyState.companies = [monolith, engawa, { ...engawa, id: "c3", name: "Archived", status: "archived" } as Company];
    await render(<AllCompaniesInboxPage />);
    const inbox = container.querySelector("[data-inbox-companies]");
    expect(inbox?.getAttribute("data-inbox-companies")).toBe("c1,c2");
    expect(inbox?.getAttribute("data-inbox-multi-company")).toBe("true");
    expect(issuesState.calls).toHaveLength(0);
    expect(container.querySelectorAll("[data-issue-id]")).toHaveLength(0);
  });
});

describe("the all-companies tasks page view switch", () => {
  beforeEach(() => {
    companyState.companies = [monolith, engawa];
    companyState.selectedCompanyId = "c1";
    issuesState.items = [];
    issuesState.calls = [];
    nativeTasks.calls = [];
    nativeTasks.updates = [];
    nativeTasks.cancellations = [];
    nativeTasks.rows = new Map();
    nativeTasks.failedCompanies = new Set();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
    realComponents.enabled = false;
  });

  it("groups real task rows by their owning company", async () => {
    realComponents.enabled = true;
    nativeTasks.rows.set("c1", [{ id: "task-a", companyId: "c1", title: "A task", status: "todo", updatedAt: "2026-01-01T00:00:00.000Z" } as unknown as CompactIssue]);
    nativeTasks.rows.set("c2", [{ id: "task-b", companyId: "c2", title: "B task", status: "todo", updatedAt: "2026-01-01T00:00:00.000Z" } as unknown as CompactIssue]);
    await render(<AllCompaniesTasksRoute />);
    const group = container.querySelector('select') as HTMLSelectElement;
    expect(group, container.innerHTML).not.toBeNull();
    await act(async () => { group.value = "company"; group.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.textContent).toContain("Monolith");
    expect(container.textContent).toContain("Engawa");
    expect(container.querySelector('[data-issue-id="task-a"]')).not.toBeNull();
    expect(container.querySelector('[data-issue-id="task-b"]')).not.toBeNull();
    expect(issuesState.calls).toHaveLength(0);
  });

  it("routes All companies tasks through CoordinatorTasks with every accessible company", async () => {
    nativeTasks.rows.set("c1", [{ id: "task-a", companyId: "c1", identifier: "MON-1", title: "Monolith task", status: "todo", updatedAt: "2026-01-01T00:00:00.000Z" } as unknown as CompactIssue]);
    nativeTasks.rows.set("c2", [{ id: "task-b", companyId: "c2", identifier: "ENG-2", title: "Engawa task", status: "todo", updatedAt: "2026-01-01T00:00:00.000Z" } as unknown as CompactIssue]);
    await render(<AllCompaniesTasksRoute />);
    expect(nativeTasks.calls.map(call => call.companyId).sort()).toEqual(["c1", "c2"]);
    expect(nativeTasks.calls[0]?.filters).toMatchObject({ projection: "index", limit: 200, offset: 0, includeRoutineExecutions: true, includeAgentCreatedTasks: true });
    expect(container.querySelector("[data-native-task-toolbar]")).not.toBeNull();
    expect(container.querySelector("[data-native-task-list]")).not.toBeNull();
    expect(container.querySelector("[data-native-task-toolbar]")?.getAttribute("data-native-filter-options")).toBe("2:2:2");
    expect(container.textContent).toContain("Monolith task");
    expect(container.textContent).toContain("Engawa task");
    expect(container.querySelector('[data-native-task][href="/MON/issues/MON-1"]')).not.toBeNull();
    expect(container.querySelector('[data-native-task][href="/ENG/issues/ENG-2"]')).not.toBeNull();
    expect(issuesState.calls).toHaveLength(0);
  });


  it("keeps repeated project IDs attached to the task's owning company", async () => {
    nativeTasks.rows.set("c1", [{ id: "task-a", companyId: "c1", title: "A task", status: "todo", projectId: "shared-project" } as unknown as CompactIssue]);
    nativeTasks.rows.set("c2", [{ id: "task-b", companyId: "c2", title: "B task", status: "todo", projectId: "shared-project" } as unknown as CompactIssue]);
    await render(<AllCompaniesTasksRoute />);
    expect(container.querySelector('[data-native-task][href="/MON/issues/task-a"]')?.getAttribute("data-project-name")).toBe("c1 project");
    expect(container.querySelector('[data-native-task][href="/ENG/issues/task-b"]')?.getAttribute("data-project-name")).toBe("c2 project");
  });

  it("updates a company B task and invalidates only B while company A is selected", async () => {
    nativeTasks.rows.set("c1", [{ id: "task-a", companyId: "c1", title: "A task", status: "todo" } as unknown as CompactIssue]);
    nativeTasks.rows.set("c2", [{ id: "task-b", companyId: "c2", title: "B task", status: "todo" } as unknown as CompactIssue]);
    const view = await render(<AllCompaniesTasksRoute />);
    expect(companyState.selectedCompanyId).toBe("c1");
    expect(container.textContent).toContain("B task");
    await act(async () => {
      (container.querySelector('[data-native-task-toolbar] button') as HTMLButtonElement).click();
    });
    const updateButton = container.querySelector('[data-update-task="task-b"]') as HTMLButtonElement;
    expect(updateButton).not.toBeNull();
    await act(async () => { updateButton.click(); });
    await vi.waitFor(() => expect(nativeTasks.updates).toContainEqual({ id: "task-b", data: { status: "in_progress" } }));
    await vi.waitFor(() => expect(view.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.issues.list("c2") }));
    expect(view.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.attention("c2") });
    expect(view.invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.issues.list("c1") });
    expect(view.invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.attention("c1") });
  });

  it("routes cancellation of a company B task through its cancellation flow while company A is selected", async () => {
    nativeTasks.rows.set("c1", [{ id: "task-a", companyId: "c1", title: "A task", status: "todo" } as unknown as CompactIssue]);
    nativeTasks.rows.set("c2", [{ id: "task-b", companyId: "c2", title: "B task", status: "todo" } as unknown as CompactIssue]);
    const view = await render(<AllCompaniesTasksRoute />);
    await act(async () => { (container.querySelector('[data-native-task-toolbar] button') as HTMLButtonElement).click(); });
    const cancelButton = container.querySelector('[data-cancel-task="task-b"]') as HTMLButtonElement;
    await act(async () => { cancelButton.click(); });
    expect(nativeTasks.cancellations).toEqual(["task-b"]);
    expect(nativeTasks.updates).toHaveLength(0);
    await vi.waitFor(() => expect(view.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.issues.list("c2") }));
    expect(view.invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.issues.list("c1") });
  });

  it("keeps successful company tasks visible when another company request fails", async () => {
    nativeTasks.rows.set("c1", [{ id: "task-a", companyId: "c1", title: "A task", status: "todo" } as unknown as CompactIssue]);
    nativeTasks.failedCompanies.add("c2");
    await render(<AllCompaniesTasksRoute />);
    expect(nativeTasks.calls.map(call => call.companyId).sort()).toEqual(["c1", "c2"]);
    expect(container.textContent).toContain("A task");
    expect(container.textContent).toContain("Engawa: denied");
    expect(container.querySelectorAll('[role="alert"]').length).toBeGreaterThan(0);
  });

  it("loads another page only for the company with more native tasks", async () => {
    nativeTasks.rows.set("c1", Array.from({ length: 200 }, (_, index) => ({
      id: `task-${index}`, companyId: "c1", title: `Task ${index}`, status: "todo", updatedAt: "2026-01-01T00:00:00.000Z",
    } as unknown as CompactIssue)));
    await render(<AllCompaniesTasksRoute />);
    const loadMore = [...container.querySelectorAll("button")].find(button => button.textContent?.includes("Load more"));
    expect(loadMore).toBeDefined();
    await act(async () => { (loadMore as HTMLButtonElement).click(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(nativeTasks.calls.some(call => call.companyId === "c1" && call.filters.offset === 200)).toBe(true);
    expect(nativeTasks.calls.some(call => call.companyId === "c2" && call.filters.offset === 200)).toBe(false);
  });
});
