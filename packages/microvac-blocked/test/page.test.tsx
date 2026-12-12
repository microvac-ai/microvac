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
function CHILD(nextId: string, reasonId?: string) {
  return { id: "blocked_by_child", label: "Blocked by a subtask", priority: 30, detail: { issueId: nextId, identifier: `MON-${nextId}`, reasonId } };
}

async function flush() {
  for (let i = 0; i < 4; i += 1) await act(async () => await Promise.resolve());
}

async function render(target?: ReportTarget) {
  const Page = createBlockedPage(target);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Page)));
  await flush();
}

function cause(id: string) {
  return container.querySelector<HTMLElement>(`[data-blocked-cause="${id}"]`)!;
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
  it("renders native blocked lists for the supplied companies with company-specific links", async () => {
    fake.tasks = [task("1", { blockReason: FAILED })];
    const Page = createBlockedPage();
    root = createRoot(container);
    await act(async () => root!.render(createElement(Page, { companies: [
      { id: "c1", name: "Monolith", issuePrefix: "MON" },
      { id: "c2", name: "Engawa", issuePrefix: "ENG" },
    ] })));
    await flush();
    expect(container.textContent).toContain("Monolith");
    expect(container.textContent).toContain("Engawa");
    expect(fake.calls.filter(([kind]) => kind === "list").map(([, company]) => company)).toEqual(["c1", "c1", "c2", "c2"]);
    expect([...container.querySelectorAll<HTMLAnchorElement>("[data-blocked-cause] a")].map((a) => a.getAttribute("href"))).toEqual(["/MON/issues/MON-1", "/ENG/issues/MON-1"]);
  });
  it("collapses a chain into one card, titled by the end of the chain, with a clickable breadcrumb", async () => {
    const attention = { state: "needs_attention" as const, terminalBlocker: { id: "1192", identifier: "MON-1192", title: "Relaunch ArgoCD sync" } };
    fake.tasks = [
      task("970", { blockReason: CHILD("1164", "awaiting_human_answer"), blockerAttention: attention }),
      task("1164", { blockReason: CHILD("1169", "awaiting_human_answer"), blockerAttention: attention }),
      task("1169", { blockReason: CHILD("1170", "awaiting_human_answer"), blockerAttention: attention }),
      task("1170", { blockReason: CHILD("1192", "awaiting_human_answer"), blockerAttention: attention }),
    ];
    await render();
    const cards = [...container.querySelectorAll<HTMLElement>("[data-blocked-cause]")];
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.dataset.blockedCause).toBe("1192");
    expect(card.textContent).toContain("Relaunch ArgoCD sync");
    expect(card.querySelector("a")!.getAttribute("href")).toBe("/issues/MON-1192");
    const chain = [...card.querySelectorAll<HTMLAnchorElement>("[data-testid=blocked-cause-chain] a")].map((a) => a.textContent);
    expect(chain).toEqual(["MON-970", "MON-1164", "MON-1169", "MON-1170", "MON-1192"]);
    expect(container.querySelector("[data-testid=blocked-total]")!.textContent).toBe("0 stuck, 1 cause total");
  });

  it("gives an out-of-chain blocked task its own card, with the same badge and tint", async () => {
    fake.tasks = [task("1", { blockReason: FAILED }), task("2", { status: "blocked" })];
    await render();
    const cards = [...container.querySelectorAll<HTMLElement>("[data-blocked-cause]")];
    expect(cards.map((c) => c.dataset.blockedCause).sort()).toEqual(["1", "2"]);
    for (const card of cards) {
      expect(card.dataset.causeBadge).toBe("agent_failed");
      expect(card.className).toContain("border-l-destructive");
    }
    expect(container.querySelector("[data-testid=blocked-total]")!.textContent).toBe("2 stuck, 2 causes total");
  });

  it("badges and tints awaiting_human and agent_running distinctly from agent_failed", async () => {
    fake.tasks = [
      task("human", { blockReason: CHILD("x", "awaiting_human_answer") }),
      task("running", { blockReason: { id: "waiting_on_ci", label: "Waiting on CI", priority: 50 }, blockerAttention: { state: "covered" } }),
    ];
    await render();
    expect(cause("human").dataset.causeBadge).toBe("awaiting_human");
    expect(cause("human").textContent).toContain("Waiting on human");
    expect(cause("human").className).toContain("border-l-amber-500");
    expect(cause("running").dataset.causeBadge).toBe("agent_running");
    expect(cause("running").textContent).toContain("Agent working");
    expect(cause("running").className).toContain("border-l-blue-500");
  });

  it("separates tasks to handle from normal waits, folds waits by default, and labels chain status icons", async () => {
    fake.tasks = [
      task("action", { status: "blocked", blockReason: FAILED }),
      task("wait", {
        status: "blocked",
        blockReason: { id: "waiting_on_ci", label: "Waiting", priority: 50, detail: { text: "CI build 742" } },
        blockerAttention: { state: "covered", terminalBlocker: { id: "wait", identifier: "MON-wait", status: "blocked" } },
      }),
      task("child", {
        status: "in_progress",
        blockReason: CHILD("wait"),
        blockerAttention: { state: "covered", terminalBlocker: { id: "wait", identifier: "MON-wait", status: "blocked" } },
      }),
    ];
    await render();

    expect(container.querySelector('[data-blocked-section="needs_attention"]')?.textContent).toContain("To handle");
    const waiting = container.querySelector<HTMLDetailsElement>('[data-blocked-section="normal_waiting"]')!;
    expect(waiting).not.toBeNull();
    expect(waiting.open).toBe(false);
    expect(waiting.querySelector("summary")?.textContent).toContain("Normal waiting");
    expect(cause("wait").textContent).toContain("Waiting — CI build 742");

    const chain = cause("wait").querySelector('[data-testid="blocked-cause-chain"]')!;
    const icons = [...chain.querySelectorAll<SVGElement>("svg[role=img][aria-label]")];
    expect(icons.map((icon) => icon.getAttribute("aria-label"))).toContain("Blocked");
    expect(icons.length).toBeGreaterThan(0);
  });

  it.each([
    ["active_child", true, "Waiting on child task"],
    ["active_dependency", true, "Waiting on dependency"],
    ["scheduled_monitor", true, "Scheduled monitor"],
    ["pending_decision", false, "Decision pending"],
    ["ready_to_resume", false, "Ready to resume"],
    ["stalled_review", false, "Review stalled"],
    ["attention_required", false, "Attention required"],
    ["agent_failed", false, "Agent failed"],
  ] as const)("renders %s with a labeled status icon in the expected section", async (reason, normalWait, label) => {
    fake.tasks = [task("root", {
      status: "blocked",
      blockerAttention: {
        state: normalWait ? "covered" : "needs_attention",
        reason,
        terminalBlocker: { id: "terminal", identifier: "MON-terminal", title: "Terminal blocker", status: "todo" },
      },
    })];
    await render();

    const card = cause("terminal");
    expect(card.querySelector('[data-testid="blocked-cause-badge"]')?.textContent).toContain(label);
    expect(card.querySelector('[data-testid="blocked-cause-detail"]')?.textContent).toContain(label);
    expect(Boolean(container.querySelector('[data-blocked-section="normal_waiting"]'))).toBe(normalWait);
    expect(Boolean(container.querySelector('[data-blocked-section="needs_attention"]'))).toBe(!normalWait);
    const icons = [...card.querySelectorAll('[data-testid="blocked-cause-chain"] svg[role="img"][aria-label]')];
    expect(icons.length).toBe(2);
    expect(icons.every((icon) => Boolean(icon.getAttribute("aria-label")))).toBe(true);
  });

  it("shows the monitor's next-check date and overrides monitor when its terminal task is in review", async () => {
    fake.tasks = [task("review-root", {
      status: "blocked",
      monitorNextCheckAt: "2027-01-15T16:30:00.000Z",
      blockerAttention: {
        state: "covered",
        reason: "scheduled_monitor",
        terminalBlocker: { id: "review-terminal", identifier: "MON-review", title: "Review task", status: "in_review" },
      },
    })];
    await render();

    const card = cause("review-terminal");
    expect(card.querySelector('[data-testid="blocked-cause-badge"]')?.textContent).toContain("Review stalled");
    expect(card.querySelector('[data-testid="blocked-cause-detail"]')?.textContent).toContain("Next check:");
    expect(card.querySelector('[data-testid="blocked-cause-detail"] time')?.getAttribute("datetime")).toBe("2027-01-15T16:30:00.000Z");
    expect(container.querySelector('[data-blocked-section="normal_waiting"]')).toBeNull();
    expect(container.querySelector('[data-blocked-section="needs_attention"]')).not.toBeNull();
  });

  it("shows the distinct terminal blocker's scheduled check date", async () => {
    fake.tasks = [task("root", {
      status: "blocked",
      blockerAttention: {
        state: "covered",
        reason: "scheduled_monitor",
        terminalBlocker: { id: "scheduled", identifier: "MON-scheduled", title: "Monitored task", status: "in_progress", monitorNextCheckAt: "2027-01-15T16:30:00.000Z" },
      },
    })];
    await render();
    expect(cause("scheduled").querySelector('[data-testid="blocked-cause-detail"] time')?.getAttribute("datetime")).toBe("2027-01-15T16:30:00.000Z");
  });

  it("shows the terminal child link as the detail for active_child", async () => {
    fake.tasks = [task("root", {
      status: "blocked",
      blockerAttention: {
        state: "covered",
        reason: "active_child",
        terminalBlocker: { id: "child", identifier: "MON-child", title: "Child task", status: "in_progress" },
      },
    })];
    await render();
    expect(cause("child").querySelector('[data-testid="blocked-cause-detail"] a')?.textContent).toBe("MON-child");
  });

  it("says when nothing is blocked", async () => {
    await render();
    expect(container.textContent).toContain("Nothing is blocked.");
  });

  it("retries the run on the deepest task of the chain, and says why nothing started", async () => {
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render();
    await click(button(cause("2"), "Retry run"));
    expect(fake.calls).toContainEqual(["retry", "2"]);
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Run restarted" });

    fake.retryOutcome = { started: false, message: "The agent is paused." };
    await click(button(cause("2"), "Retry run"));
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Nothing started", body: "The agent is paused." });
  });

  it("unblocks a task by moving it to To do, and it leaves the page", async () => {
    fake.tasks = [task("3", { status: "blocked" })];
    await render();
    await click(button(cause("3"), "Unblock"));
    expect(fake.calls).toContainEqual(["update", "3", { status: "todo" }]);
    expect(cause("3")).toBeNull();
    expect(container.textContent).toContain("Nothing is blocked.");
  });

  it("reassigns through the assignee picker", async () => {
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render();
    const select = cause("2").querySelector<HTMLSelectElement>("[data-testid=assignee]")!;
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
    expect(button(cause("2"), "Report to agent")).toBeUndefined();
  });

  it("reports to the configured agent with a subtask, and follows a config change", async () => {
    let agent = "";
    const listeners = new Set<() => void>();
    const target: ReportTarget = { get: () => agent, subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) };
    fake.tasks = [task("1", { blockReason: CHILD("965") })];
    await render(target);
    expect(button(cause("1"), "Report to agent")).toBeUndefined();

    agent = "agent-9";
    await act(async () => listeners.forEach((listener) => listener()));
    await click(button(cause("1"), "Report to agent"));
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
    await click(button(cause("2"), "Report to agent"));
    const create = fake.calls.find((call) => call[0] === "create")!;
    expect(create[2]).toMatchObject({ parentId: "2", assigneeAgentId: "daneel-1" });
  });

  it("prefers the configured agent and does not look Daneel up", async () => {
    fake.daneelAgentId = "daneel-1";
    fake.tasks = [task("2", { blockReason: FAILED })];
    await render({ get: () => "agent-9" });
    expect(fake.calls.some((call) => call[0] === "get")).toBe(false);
    await click(button(cause("2"), "Report to agent"));
    expect(fake.calls.find((call) => call[0] === "create")![2]).toMatchObject({ assigneeAgentId: "agent-9" });
  });

  it("keeps the task and shows the error when an action fails", async () => {
    fake.tasks = [task("3", { status: "blocked" })];
    await render();
    fake.failNext = "update";
    await click(button(cause("3"), "Unblock"));
    expect(fake.toasts.at(-1)).toMatchObject({ title: "Unblock failed", body: "update refused", tone: "error" });
    expect(cause("3")).not.toBeNull();
    expect(button(cause("3"), "Unblock")!.disabled).toBe(false);
  });

  it("excludes a task deliberately moved to backlog, even with a stale block reason", async () => {
    fake.tasks = [task("1", { blockReason: FAILED }), task("2", { status: "backlog", blockReason: FAILED })];
    await render();
    expect(cause("1")).not.toBeNull();
    expect(cause("2")).toBeNull();
    expect(container.querySelector("[data-testid=blocked-total]")!.textContent).toBe("1 stuck, 1 cause total");
  });

  describe("sort mode", () => {
    function sortButton(label: string) {
      return button(container.querySelector<HTMLElement>("[data-testid=blocked-sort-mode]")!, label)!;
    }

    it("defaults to By type: grouped by badge, agent_failed ahead of the rest", async () => {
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
      expect([...list.querySelectorAll("[data-blocked-cause]")].map((el) => el.getAttribute("data-blocked-cause"))).toEqual(["new", "old"]);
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
