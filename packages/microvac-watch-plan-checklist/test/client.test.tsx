// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WatchPlanChecklistOccupant } from "../src/client.js";
import { __resetWatchPlanFake, __setFakeQueryData, queryCalls } from "./fake-ui.js";
import type { GetWatchPlanResponse } from "../src/types.js";

let container: HTMLDivElement;
let root: Root;

function mount(context: Record<string, unknown>) {
  act(() => {
    root.render(<WatchPlanChecklistOccupant context={context as any} />);
  });
}

describe("WatchPlanChecklistOccupant", () => {
  beforeEach(() => {
    __resetWatchPlanFake();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders nothing outside an issue context", () => {
    mount({ entityType: "project", entityId: "p-1" });
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing when the issue has no watch plan", () => {
    __setFakeQueryData({ plan: null } satisfies GetWatchPlanResponse);
    mount({ entityType: "issue", entityId: "issue-1" });
    expect(container.innerHTML).toBe("");
  });

  it("queries the issue's watch plan on an interval", () => {
    __setFakeQueryData({ plan: null } satisfies GetWatchPlanResponse);
    mount({ entityType: "issue", entityId: "issue-1" });
    expect(queryCalls.at(-1)).toEqual({ queryKey: ["microvac-watch-plan-checklist", "issue-1"], enabled: true, refetchInterval: 15_000 });
  });

  it("lists each check with its status, highlighting the current one", () => {
    __setFakeQueryData({
      plan: {
        status: "running",
        currentCheckIndex: 1,
        checks: [
          { type: "pr_ci", status: "passed" },
          { type: "pr_merge", status: "pending" },
        ],
        pausedReason: null,
        headSha: null,
        nextCheckAt: "2026-12-16T12:00:00.000Z",
        updatedAt: "2026-12-16T11:55:00.000Z",
      },
    } satisfies GetWatchPlanResponse);
    mount({ entityType: "issue", entityId: "issue-1" });
    const rows = container.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Passed");
    expect(rows[0]!.textContent).toContain("PR CI checks");
    expect(rows[1]!.getAttribute("aria-current")).toBe("step");
    expect(rows[0]!.getAttribute("aria-current")).toBeNull();
    expect(container.textContent).toContain("Next check");
  });

  it("shows the paused reason when the plan failed a check", () => {
    __setFakeQueryData({
      plan: {
        status: "paused",
        currentCheckIndex: 0,
        checks: [{ type: "pr_ci", status: "failed" }],
        pausedReason: "pr_ci failed: checks did not pass",
        headSha: null,
        nextCheckAt: null,
        updatedAt: "2026-12-16T11:55:00.000Z",
      },
    } satisfies GetWatchPlanResponse);
    mount({ entityType: "issue", entityId: "issue-1" });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("pr_ci failed: checks did not pass");
    expect(container.textContent).not.toContain("Next check");
  });

  it("shows the head SHA restart once the plan is pinned to a commit", () => {
    __setFakeQueryData({
      plan: {
        status: "running",
        currentCheckIndex: 0,
        checks: [{ type: "pr_ci", status: "pending" }],
        pausedReason: null,
        headSha: "abcdef1234567890",
        nextCheckAt: "2026-12-16T12:00:00.000Z",
        updatedAt: "2026-12-16T11:55:00.000Z",
      },
    } satisfies GetWatchPlanResponse);
    mount({ entityType: "issue", entityId: "issue-1" });
    expect(container.textContent).toContain("abcdef1");
  });

  it("falls back to the raw check type for an unknown check (forward compatibility)", () => {
    __setFakeQueryData({
      plan: {
        status: "running",
        currentCheckIndex: 0,
        checks: [{ type: "future_check_kind", status: "pending" }],
        pausedReason: null,
        headSha: null,
        nextCheckAt: null,
        updatedAt: "2026-12-16T11:55:00.000Z",
      },
    } satisfies GetWatchPlanResponse);
    mount({ entityType: "issue", entityId: "issue-1" });
    expect(container.textContent).toContain("future_check_kind");
  });
});
