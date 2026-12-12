// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useBlockedCount } from "../src/useBlockedTasks.js";
import type { BlockedTask } from "../src/types.js";
import { fake } from "./fake-ui.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

const FAILED = { id: "agent_failed", label: "Agent failed", priority: 20 };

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

function Probe({ companyId, allCompanies }: { companyId: string | null; allCompanies?: boolean }) {
  const count = useBlockedCount({ companyId, allCompanies });
  return createElement("span", { "data-testid": "count" }, String(count));
}

async function render(props: { companyId: string | null; allCompanies?: boolean }) {
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(Probe, props));
  });
  // Flush the async queryFn tick (fake useQuery resolves after one microtask).
  await act(async () => await Promise.resolve());
}

beforeEach(() => {
  fake.reset();
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("useBlockedCount", () => {
  it("counts the single selected company's stuck causes outside All companies mode", async () => {
    fake.tasks = [task("1", { blockReason: FAILED })];
    await render({ companyId: "c1" });
    expect(container.querySelector("[data-testid='count']")?.textContent).toBe("1");
  });

  it("is undefined without a selected company outside All companies mode", async () => {
    await render({ companyId: null });
    expect(container.querySelector("[data-testid='count']")?.textContent).toBe("undefined");
  });

  it("counts across every company in All companies mode, even without a selected company", async () => {
    fake.allCompaniesTasks = [task("a", { blockReason: FAILED }), task("b", { blockReason: FAILED })];
    await render({ companyId: null, allCompanies: true });
    expect(container.querySelector("[data-testid='count']")?.textContent).toBe("2");
  });
});
