// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Project } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectPauseControls } from "./ProjectPauseControls";

const calls = vi.hoisted(() => [] as Array<[string, string, unknown]>);
vi.mock("./api", () => ({
  projectPauseApi: {
    pause: (id: string, body: unknown) => { calls.push(["pause", id, body]); return Promise.resolve({}); },
    snooze: (id: string, body: unknown) => { calls.push(["snooze", id, body]); return Promise.resolve({}); },
    resume: (id: string) => { calls.push(["resume", id, {}]); return Promise.resolve({}); },
  },
}));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const base = { id: "p1", companyId: "c1", urlKey: "website", name: "Website", pausedAt: null, pauseReason: null, resumeAt: null, pauseNote: null };
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  calls.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

async function render(project: Record<string, unknown>) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ProjectPauseControls project={project as unknown as Project} defaultResumeBehaviour="ask" />
      </QueryClientProvider>,
    );
  });
}

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label) as HTMLButtonElement;

async function click(node: HTMLElement) {
  await act(async () => { node.click(); });
}

describe("ProjectPauseControls", () => {
  it("pauses with the stop-runs box unchecked by default", async () => {
    await render(base);
    await click(button("Pause"));
    expect(document.body.textContent).toContain("Pause Website");
    expect(document.querySelector<HTMLButtonElement>('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("false");
    await click(button("Pause project"));
    expect(calls).toEqual([["pause", "p1", { note: undefined, stopActiveRuns: false }]]);
  });

  it("snoozes with the company resume behaviour prefilled", async () => {
    await render(base);
    await click(button("Snooze"));
    expect(document.querySelector<HTMLSelectElement>("#project-snooze-behaviour")?.value).toBe("ask");
    await click(button("6 months"));
    await click(button("Snooze project"));
    expect(calls[0][0]).toBe("snooze");
    expect(calls[0][2]).toMatchObject({ resumeBehaviour: "ask", stopActiveRuns: false });
  });

  it("shows the snooze date and resumes, and stays out of a budget hold", async () => {
    await render({ ...base, pausedAt: "2026-12-01", pauseReason: "manual", resumeAt: "2027-06-01T12:00:00Z" });
    expect(container.textContent).toContain("Snoozed until Jun 1, 2027");
    await click(button("Resume"));
    expect(calls).toEqual([["resume", "p1", {}]]);

    await render({ ...base, pausedAt: "2026-12-01", pauseReason: "budget" });
    expect(container.textContent).toBe("");
  });
});
