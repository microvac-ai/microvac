// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBlockedPage, type ReportTarget } from "../src/page.js";
import type { BlockedTask } from "../src/types.js";
import { fake } from "./fake-ui.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

function task(id: string, extra: Partial<BlockedTask> = {}): BlockedTask {
  return {
    id,
    identifier: `MON-${id}`,
    title: `Task ${id}`,
    status: "in_progress",
    assigneeAgentId: "agent-1",
    assigneeUserId: null,
    updatedAt: "2026-12-02T10:00:00.000Z",
    ...extra,
  };
}

const FAILED = { id: "agent_failed", label: "Agent failed", priority: 20 };
const CHILD = { id: "blocked_by_child", label: "Blocked by a subtask", priority: 30, detail: { identifier: "MON-965" } };

async function flush() {
  for (let i = 0; i < 4; i += 1) await act(async () => await Promise.resolve());
}

async function render(target?: ReportTarget) {
  const Page = createBlockedPage(target);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Page)));
  await flush();
}

function row(id: string) {
  return container.querySelector<HTMLElement>(`[data-blocked-task="${id}"]`)!;
}

function button(scope: HTMLElement, text: string) {
  return [...scope.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
}

async function click(element: HTMLElement | undefined) {
  if (!element) throw new Error("no such button");
  await act(async () => element.click());
  await flush();
}

beforeEach(() => {
  fake.reset();
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
});

describe("Blocked page", () => {
  it("lists blocked tasks by reason, with their detail and a link to the issue", async () => {
    fake.tasks = [task("1", { blockReason: CHILD }), task("2", { blockReason: FAILED }), task("3", { status: "blocked" })];
    await render();
    const groups = [...container.querySelectorAll<HTMLElement>("[data-blocked-group]")];
    expect(groups.map((group) => group.dataset.blockedGroup)).toEqual(["agent_failed", "blocked_by_child", "status_blocked"]);
    expect(groups[2]!.querySelector("h2")!.textContent).toContain("Status: blocked");
    expect(row("1").textContent).toContain("blocked by MON-965");
    expect(row("1").querySelector("a")!.getAttribute("href")).toBe("/issues/MON-1");
    expect(container.querySelector("[data-testid=blocked-total]")!.textContent).toBe("3 stuck, 3 tasks total");
    expect(fake.calls).toContainEqual(["list", "c1", { blockReason: "*", includeBlockedBy: true }]);
    expect(fake.calls).toContainEqual(["list", "c1", { status: "blocked", includeBlockedBy: true }]);
  });

  it("says when nothing is blocked", async () => {
    await render();
    expect(container.textContent).toContain("Nothing is blocked.");
  });

  it("retries the run, and says why nothing started", async () => {
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render();
    await click(button(row("2"), "Retry run"));
    expect(fake.calls).toContainEqual(["retry", "2"]);
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Run restarted" });

    fake.retryOutcome = { started: false, message: "The agent is paused." };
    await click(button(row("2"), "Retry run"));
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Nothing started", body: "The agent is paused." });
  });

  it("unblocks a task by moving it to To do, and it leaves the page", async () => {
    fake.tasks = [task("3", { status: "blocked" })];
    await render();
    await click(button(row("3"), "Unblock"));
    expect(fake.calls).toContainEqual(["update", "3", { status: "todo" }]);
    expect(row("3")).toBeNull();
    expect(container.textContent).toContain("Nothing is blocked.");
  });

  it("reassigns through the assignee picker", async () => {
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render();
    const select = row("2").querySelector<HTMLSelectElement>("[data-testid=assignee]")!;
    await act(async () => {
      select.value = "agent-2";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    expect(fake.calls).toContainEqual(["update", "2", { assigneeAgentId: "agent-2", assigneeUserId: null }]);
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Task reassigned" });
  });

  it("hides Report to agent while no agent is set", async () => {
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render({ get: () => "  " });
    expect(button(row("2"), "Report to agent")).toBeUndefined();
  });

  it("reports to the configured agent with a subtask, and follows a config change", async () => {
    let agent = "";
    const listeners = new Set<() => void>();
    const target: ReportTarget = { get: () => agent, subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) };
    fake.tasks = [task("1", { blockReason: CHILD })];
    await render(target);
    expect(button(row("1"), "Report to agent")).toBeUndefined();

    agent = "agent-9";
    await act(async () => listeners.forEach((listener) => listener()));
    await click(button(row("1"), "Report to agent"));
    const create = fake.calls.find((call) => call[0] === "create")!;
    expect(create[1]).toBe("c1");
    expect(create[2]).toMatchObject({ parentId: "1", assigneeAgentId: "agent-9", status: "todo", title: "Unblock MON-1: Task 1" });
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Reported in MON-99" });
  });

  it("reports to the company's Daneel when no agent is set", async () => {
    fake.daneelAgentId = "daneel-1";
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render({ get: () => "" });
    expect(fake.calls).toContainEqual(["get", "/microvac/daneel/companies/c1"]);
    await click(button(row("2"), "Report to agent"));
    const create = fake.calls.find((call) => call[0] === "create")!;
    expect(create[2]).toMatchObject({ parentId: "2", assigneeAgentId: "daneel-1" });
  });

  it("prefers the configured agent and does not look Daneel up", async () => {
    fake.daneelAgentId = "daneel-1";
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render({ get: () => "agent-9" });
    expect(fake.calls.some((call) => call[0] === "get")).toBe(false);
    await click(button(row("2"), "Report to agent"));
    expect(fake.calls.find((call) => call[0] === "create")![2]).toMatchObject({ assigneeAgentId: "agent-9" });
  });

  it("keeps the task and shows the error when an action fails", async () => {
    fake.tasks = [task("3", { status: "blocked" })];
    await render();
    fake.failNext = "update";
    await click(button(row("3"), "Unblock"));
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Unblock failed", body: "update refused", tone: "error" });
    expect(row("3")).not.toBeNull();
    expect(button(row("3"), "Unblock")!.disabled).toBe(false);
  });

  it("marks a task waiting on active work blue, not red, and says what it waits on", async () => {
    fake.tasks = [
      task("1", { blockReason: CHILD, blockerAttention: { state: "stalled" } }),
      task("2", { blockReason: FAILED, blockerAttention: { state: "covered" } }),
    ];
    await render();
    expect(row("1").dataset.blockStatus).toBe("stuck");
    expect(row("1").textContent).toContain("Stuck");
    // FAILED is the task's own agent_failed, so it stays stuck regardless of blockerAttention.
    expect(row("2").dataset.blockStatus).toBe("stuck");
    act(() => root!.unmount());

    fake.reset();
    fake.tasks = [task("3", { blockReason: CHILD, blockerAttention: { state: "covered" } })];
    await render();
    expect(row("3").dataset.blockStatus).toBe("waiting");
    expect(row("3").textContent).toContain("Waiting");
    expect(row("3").textContent).toContain("waiting on MON-965");
    expect(container.querySelector("[data-testid=blocked-total]")!.textContent).toBe("0 stuck, 1 task total");
  });

  it("excludes a task deliberately moved to backlog, even with a stale block reason", async () => {
    fake.tasks = [task("1", { blockReason: FAILED }), task("2", { status: "backlog", blockReason: FAILED })];
    await render();
    expect(row("1")).not.toBeNull();
    expect(row("2")).toBeNull();
    expect(container.querySelector("[data-testid=blocked-total]")!.textContent).toBe("1 stuck, 1 task total");
  });

  describe("sort mode", () => {
    function sortButton(label: string) {
      return button(container.querySelector<HTMLElement>("[data-testid=blocked-sort-mode]")!, label)!;
    }

    it("defaults to By type: grouped, stuck tasks ahead of waiting ones", async () => {
      fake.tasks = [task("1", { blockReason: FAILED })];
      await render();
      expect(container.querySelector("[data-blocked-group]")).not.toBeNull();
      expect(container.querySelector("[data-testid=blocked-chronological-list]")).toBeNull();
      expect(sortButton("By type").getAttribute("aria-pressed")).toBe("true");
      expect(sortButton("Chronological").getAttribute("aria-pressed")).toBe("false");
    });

    it("switches to Chronological: one flat list, most recent first, no groups", async () => {
      fake.tasks = [
        task("old", { blockReason: FAILED, updatedAt: "2026-12-01T09:00:00.000Z" }),
        task("new", { status: "blocked", updatedAt: "2026-12-03T09:00:00.000Z" }),
      ];
      await render();
      await click(sortButton("Chronological"));
      expect(container.querySelector("[data-blocked-group]")).toBeNull();
      const list = container.querySelector("[data-testid=blocked-chronological-list]")!;
      expect([...list.querySelectorAll("[data-blocked-task]")].map((el) => el.getAttribute("data-blocked-task"))).toEqual(["new", "old"]);
      expect(sortButton("Chronological").getAttribute("aria-pressed")).toBe("true");
    });

    it("persists the chosen mode across a reload (same company, a fresh page instance)", async () => {
      fake.tasks = [task("1", { blockReason: FAILED })];
      await render();
      await click(sortButton("Chronological"));
      expect(container.querySelector("[data-testid=blocked-chronological-list]")).not.toBeNull();

      act(() => root!.unmount());
      fake.reset();
      fake.tasks = [task("1", { blockReason: FAILED })];
      await render();
      expect(container.querySelector("[data-testid=blocked-chronological-list]")).not.toBeNull();
      expect(container.querySelector("[data-blocked-group]")).toBeNull();
      expect(sortButton("Chronological").getAttribute("aria-pressed")).toBe("true");
    });
  });
});
