// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  retryTask: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  agents: vi.fn(),
  selector: vi.fn(),
}));

vi.mock("@/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client")>();
  return { ...actual, api: { ...actual.api, get: mocks.get } };
});
vi.mock("@/api/issues", () => ({
  issuesApi: { retryTask: mocks.retryTask, update: mocks.update, create: mocks.create },
}));
vi.mock("@/api/agents", () => ({ agentsApi: { list: mocks.agents } }));
vi.mock("@/hooks/useResolvedViewerId", () => ({ useResolvedViewerId: () => ({ userId: "user-1" }) }));
vi.mock("@/components/InlineEntitySelector", () => ({
  InlineEntitySelector: (props: { options: { id: string; label: string }[]; value: string; onChange(id: string): void }) => {
    mocks.selector(props);
    return <span data-value={props.value}>{props.options.map((option) => option.label).join(",")}</span>;
  },
}));

import { microvacUi } from "./index";
import { BreadcrumbProvider, useBreadcrumbs } from "@/context/BreadcrumbContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Microvac UI 1.12", () => {
  it("sets the board's top bar trail from a plugin page, and does nothing outside a breadcrumb provider", async () => {
    let trail: unknown;
    function Probe() {
      trail = useBreadcrumbs().breadcrumbs;
      return null;
    }
    function Page() {
      microvacUi.useBreadcrumbs([{ label: "Floorplan", href: "/floorplan" }, { label: "microvac · abc" }]);
      return null;
    }
    root = createRoot(container);
    await act(async () => {
      root!.render(<BreadcrumbProvider><Page /><Probe /></BreadcrumbProvider>);
    });
    expect(trail).toEqual([{ label: "Floorplan", href: "/floorplan" }, { label: "microvac · abc" }]);
    await act(async () => {
      root!.render(<Page />);
    });
  });
});

describe("Microvac UI 1.2", () => {
  it("exports what 1.0 did, plus tasks, block reasons, the assignee picker and icons", () => {
    expect(microvacUi.version).toBe("1.16.0");
    for (const key of ["api", "ApiError", "queryKeys", "useQuery", "useMutation", "useQueryClient", "useSelectedCompany",
      "useViewerId", "useToast", "Link", "useNavigate", "useLocation", "useSearchParams", "Button", "Badge", "cn",
      "relativeTime", "upstream", "tasks", "blockReasons", "AssigneePicker", "icons", "useAgentRunWatch"] as const) {
      expect(microvacUi[key], key).toBeDefined();
    }
    expect(Object.keys(microvacUi.tasks).sort()).toEqual(["create", "list", "retry", "update"]);
    expect(Object.values(microvacUi.icons).every(Boolean)).toBe(true);
  });

  it("lists tasks through every page, passing the block reason filter as is", async () => {
    const page = Array.from({ length: 500 }, (_, index) => ({ id: `t${String(index).padStart(3, "0")}` }));
    mocks.get.mockResolvedValueOnce(page).mockResolvedValueOnce([{ id: "t999" }]);
    const rows = await microvacUi.tasks.list("company-1", { blockReason: "*", includeBlockedBy: true });
    expect(rows).toHaveLength(501);
    const [first, second] = mocks.get.mock.calls.map(([path]) => new URL(path as string, "http://x"));
    expect(first!.pathname).toBe("/companies/company-1/issues");
    expect(first!.searchParams.get("blockReason")).toBe("*");
    expect(first!.searchParams.get("includeBlockedBy")).toBe("true");
    expect(first!.searchParams.get("afterId")).toBeNull();
    expect(second!.searchParams.get("afterId")).toBe("t499");
    mocks.get.mockResolvedValueOnce([]);
    await microvacUi.tasks.list("company-1", { status: "blocked" });
    const third = new URL(mocks.get.mock.calls[2]![0] as string, "http://x");
    expect(third.searchParams.get("status")).toBe("blocked");
    expect(third.searchParams.has("blockReason")).toBe(false);
  });

  it("retries the run the task shows, and says why nothing started", async () => {
    mocks.retryTask.mockResolvedValueOnce({ accepted: true, stale: false, requestId: "r", presentation: null });
    await expect(microvacUi.tasks.retry({ id: "task-1", interruption: { observedRunId: "run-1" } as never })).resolves.toEqual({
      started: true,
      message: null,
    });
    expect(mocks.retryTask).toHaveBeenCalledWith("task-1", expect.objectContaining({ observedRunId: "run-1" }));
    expect(mocks.retryTask.mock.calls[0]![1].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    mocks.retryTask.mockResolvedValueOnce({ accepted: false, stale: false, requestId: null, presentation: null,
      refused: { reason: "x", message: "The agent is paused." } });
    await expect(microvacUi.tasks.retry({ id: "task-2" })).resolves.toEqual({ started: false, message: "The agent is paused." });
    expect(mocks.retryTask.mock.calls[1]![1].observedRunId).toBeNull();
  });

  it("updates and creates tasks through the board API client", async () => {
    mocks.update.mockResolvedValue({});
    mocks.create.mockResolvedValue({ id: "new" });
    await microvacUi.tasks.update("task-1", { status: "todo" });
    await microvacUi.tasks.create("company-1", { title: "t", parentId: "task-1" });
    expect(mocks.update).toHaveBeenCalledWith("task-1", { status: "todo" });
    expect(mocks.create).toHaveBeenCalledWith("company-1", { title: "t", parentId: "task-1" });
  });

  it("labels block reasons as the task rows do", () => {
    expect(microvacUi.blockReasons.label("agent_failed")).toBe("Agent failed");
    expect(microvacUi.blockReasons.label("acme:waiting-ci", "Waiting for CI")).toBe("Waiting for CI");
  });

  it("offers Me and the agents that can take a task, and reports the picked assignee", async () => {
    mocks.agents.mockResolvedValue([
      { id: "a1", name: "Builder", role: "engineer", status: "active" },
      { id: "a2", name: "Gone", role: "engineer", status: "terminated" },
    ]);
    const onChange = vi.fn();
    const { AssigneePicker } = microvacUi;
    await act(async () => {
      root = createRoot(container);
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <AssigneePicker companyId="company-1" value={{ assigneeAgentId: "a1", assigneeUserId: null }} onChange={onChange} />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toBe("Me,Builder"));
    expect(container.querySelector("[data-value]")?.getAttribute("data-value")).toBe("agent:a1");
    const props = mocks.selector.mock.calls.at(-1)![0] as { onChange(id: string): void };
    props.onChange("user:user-1");
    props.onChange("");
    expect(onChange.mock.calls).toEqual([
      [{ assigneeAgentId: null, assigneeUserId: "user-1" }],
      [{ assigneeAgentId: null, assigneeUserId: null }],
    ]);
  });
});

describe("Microvac UI 1.16", () => {
  it("exports the query view, select popover, resizable panes, empty state and error helpers a page-plugin needs (MON-1840)", () => {
    for (const key of [
      "PageSkeleton", "useQueryView", "QueryErrorState", "EmptyState",
      "SelectPopover", "ResizablePanelGroup", "ResizablePanel", "ResizableHandle",
      "classifyError", "describeError", "copyTextToClipboard",
    ] as const) {
      expect(microvacUi[key], key).toBeDefined();
    }
    expect(microvacUi.icons.CalendarClock, "CalendarClock").toBeDefined();
    expect(microvacUi.icons.Check, "Check").toBeDefined();
    expect(microvacUi.icons.Pencil, "Pencil").toBeDefined();
    expect(microvacUi.icons.X, "X").toBeDefined();
  });

  it("classifies a 404 as not_found and a 503 as transient, with readable copy for each", () => {
    expect(microvacUi.classifyError({ status: 404 })).toBe("not_found");
    expect(microvacUi.classifyError({ status: 503 })).toBe("transient");
    expect(microvacUi.describeError({ status: 404 }).title).not.toMatch(/^[a-z0-9_]+$/);
  });

  it("renders the standard query error state and calls onRetry", async () => {
    const onRetry = vi.fn();
    const { QueryErrorState } = microvacUi;
    await act(async () => {
      root = createRoot(container);
      root.render(<QueryErrorState error={{ status: 500 }} onRetry={onRetry} />);
    });
    const button = container.querySelector("button");
    expect(button).not.toBeNull();
    await act(async () => void button!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("renders an empty state and calls onAction", async () => {
    const onAction = vi.fn();
    const { EmptyState } = microvacUi;
    await act(async () => {
      root = createRoot(container);
      root.render(<EmptyState message="Nothing yet." action="Add one" onAction={onAction} />);
    });
    expect(container.textContent).toContain("Nothing yet.");
    const button = container.querySelector("button");
    await act(async () => void button!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("copies text to the clipboard through the host's own async API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await microvacUi.copyTextToClipboard("hello");
    expect(writeText).toHaveBeenCalledWith("hello");
  });
});
