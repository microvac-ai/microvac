// @vitest-environment jsdom

import { act as reactAct } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProjectFutureMilestonesCard } from "./ProjectFutureMilestonesCard";

// D022: future milestones are a lightweight, opt-in, free-text horizon per
// project. This covers expand-to-fetch, add, remove and reorder through the
// projectsApi client (mocked), matching the DecisionTypeColorSettings test
// pattern (createRoot + QueryClientProvider, no router needed).
const projectsApiMock = vi.hoisted(() => ({
  listFutureMilestones: vi.fn(),
  createFutureMilestone: vi.fn(),
  removeFutureMilestone: vi.fn(),
  reorderFutureMilestones: vi.fn(),
}));

vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/projects")>()),
  projectsApi: {
    ...(await importOriginal<typeof import("../api/projects")>()).projectsApi,
    listFutureMilestones: (...args: unknown[]) => projectsApiMock.listFutureMilestones(...args),
    createFutureMilestone: (...args: unknown[]) => projectsApiMock.createFutureMilestone(...args),
    removeFutureMilestone: (...args: unknown[]) => projectsApiMock.removeFutureMilestone(...args),
    reorderFutureMilestones: (...args: unknown[]) => projectsApiMock.reorderFutureMilestones(...args),
  },
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  await reactAct(callback);
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderCard() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  await act(async () => {
    root?.render(
      <QueryClientProvider client={queryClient}>
        <ProjectFutureMilestonesCard projectId="project-1" companyId="company-1" />
      </QueryClientProvider>,
    );
  });

  return container;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function expandButton(el: HTMLElement) {
  return el.querySelector("button") as HTMLButtonElement;
}

afterEach(() => {
  if (root) {
    const r = root;
    reactAct(() => r.unmount());
  }
  container?.remove();
  root = null;
  container = null;
  for (const mock of Object.values(projectsApiMock)) mock.mockReset();
});

const milestone = {
  id: "m-1",
  companyId: "company-1",
  projectId: "project-1",
  label: "Beta launch",
  dueApprox: "2027-Q1",
  position: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("ProjectFutureMilestonesCard (MON-1252)", () => {
  it("does not fetch milestones until expanded (opt-in, not ambient)", async () => {
    const el = await renderCard();
    expect(projectsApiMock.listFutureMilestones).not.toHaveBeenCalled();
    expect(el.querySelector("[data-testid='future-milestones-list']")).toBeNull();
  });

  it("fetches and displays milestones once expanded", async () => {
    projectsApiMock.listFutureMilestones.mockResolvedValue([milestone]);
    const el = await renderCard();

    await act(async () => {
      expandButton(el).click();
    });
    await flush();

    expect(projectsApiMock.listFutureMilestones).toHaveBeenCalledWith("project-1", "company-1");
    const items = el.querySelectorAll("[data-testid='future-milestone-item']");
    expect(items.length).toBe(1);
    expect(items[0]?.textContent).toContain("Beta launch");
    expect(items[0]?.textContent).toContain("2027-Q1");
  });

  it("shows an empty state when the project has no milestones", async () => {
    projectsApiMock.listFutureMilestones.mockResolvedValue([]);
    const el = await renderCard();

    await act(async () => {
      expandButton(el).click();
    });
    await flush();

    expect(el.querySelector("[data-testid='future-milestones-list']")?.textContent).toContain(
      "No future milestones yet.",
    );
  });

  it("adds a milestone through the label + due-approx form", async () => {
    projectsApiMock.listFutureMilestones.mockResolvedValue([]);
    projectsApiMock.createFutureMilestone.mockResolvedValue(milestone);
    const el = await renderCard();

    await act(async () => {
      expandButton(el).click();
    });
    await flush();

    const labelInput = el.querySelector("input[placeholder='Milestone label']") as HTMLInputElement;
    const dueInput = el.querySelector("input[placeholder^='Due approx']") as HTMLInputElement;

    await act(async () => {
      setInputValue(labelInput, "GA launch");
      setInputValue(dueInput, "2027-Q2");
    });

    const form = el.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(projectsApiMock.createFutureMilestone).toHaveBeenCalledWith(
      "project-1",
      { label: "GA launch", dueApprox: "2027-Q2" },
      "company-1",
    );
  });

  it("removes a milestone via its delete button", async () => {
    projectsApiMock.listFutureMilestones.mockResolvedValue([milestone]);
    projectsApiMock.removeFutureMilestone.mockResolvedValue(milestone);
    const el = await renderCard();

    await act(async () => {
      expandButton(el).click();
    });
    await flush();

    const deleteButton = el.querySelector(
      "[data-testid='future-milestone-item'] button[aria-label^='Remove']",
    ) as HTMLButtonElement;

    await act(async () => {
      deleteButton.click();
    });

    expect(projectsApiMock.removeFutureMilestone).toHaveBeenCalledWith("project-1", "m-1", "company-1");
  });

  it("reorders milestones on drag-and-drop", async () => {
    const second = { ...milestone, id: "m-2", label: "GA launch", position: 1 };
    projectsApiMock.listFutureMilestones.mockResolvedValue([milestone, second]);
    projectsApiMock.reorderFutureMilestones.mockResolvedValue([second, milestone]);
    const el = await renderCard();

    await act(async () => {
      expandButton(el).click();
    });
    await flush();

    const items = Array.from(el.querySelectorAll("[data-testid='future-milestone-item']")) as HTMLElement[];
    expect(items.length).toBe(2);

    await act(async () => {
      items[1].dispatchEvent(new Event("dragstart", { bubbles: true }));
    });
    await act(async () => {
      items[0].dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      items[0].dispatchEvent(new Event("drop", { bubbles: true }));
    });

    expect(projectsApiMock.reorderFutureMilestones).toHaveBeenCalledWith(
      "project-1",
      ["m-2", "m-1"],
      "company-1",
    );
  });
});
