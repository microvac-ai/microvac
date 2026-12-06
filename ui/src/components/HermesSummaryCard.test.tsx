// @vitest-environment jsdom

import { act as reactAct } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HermesSummaryCard } from "./HermesSummaryCard";
import { ThemeProvider } from "../context/ThemeContext";

// D023 (MON-1253): this card reads/writes the Hermes project-summary channel,
// distinct from the native `summary-slots` channel SummarySlotCard owns (a
// Hermes agent is forbidden from writing there). Covers display of a ready
// summary, the empty/generate state, the generating state, and the
// generate-request trigger, matching the ProjectFutureMilestonesCard test
// pattern (createRoot + QueryClientProvider, no router needed).
const projectsApiMock = vi.hoisted(() => ({
  getHermesSummary: vi.fn(),
  generateHermesSummary: vi.fn(),
}));

vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/projects")>()),
  projectsApi: {
    ...(await importOriginal<typeof import("../api/projects")>()).projectsApi,
    getHermesSummary: (...args: unknown[]) => projectsApiMock.getHermesSummary(...args),
    generateHermesSummary: (...args: unknown[]) => projectsApiMock.generateHermesSummary(...args),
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
        <ThemeProvider>
          <HermesSummaryCard projectId="project-1" companyId="company-1" title="Project summary" />
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  await flush();

  return container;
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

const COMPANY_ID = "company-1";
const PROJECT_ID = "project-1";

describe("HermesSummaryCard (MON-1253, D023)", () => {
  it("shows the empty state with a generate button when there is no summary yet", async () => {
    projectsApiMock.getHermesSummary.mockResolvedValue({ summary: null, generatingIssue: null });
    const el = await renderCard();

    expect(projectsApiMock.getHermesSummary).toHaveBeenCalledWith(PROJECT_ID, COMPANY_ID);
    expect(el.textContent).toContain("No summary yet");
    expect(el.querySelector("button")?.textContent).toContain("Generate a summary");
  });

  it("renders the stored summary content and its timestamp", async () => {
    projectsApiMock.getHermesSummary.mockResolvedValue({
      summary: {
        id: "s-1",
        companyId: COMPANY_ID,
        projectId: PROJECT_ID,
        content: "## Status\nAll green.",
        status: "ready",
        failureReason: null,
        generatingIssueId: null,
        lastGeneratedAt: "2026-01-01T00:00:00.000Z",
        lastGeneratedByAgentId: "agent-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      generatingIssue: null,
    });
    const el = await renderCard();

    expect(el.textContent).toContain("All green.");
    expect(el.textContent).toContain("Updated");
  });

  it("shows a generating indicator while a summary is in progress", async () => {
    projectsApiMock.getHermesSummary.mockResolvedValue({
      summary: {
        id: "s-1",
        companyId: COMPANY_ID,
        projectId: PROJECT_ID,
        content: null,
        status: "generating",
        failureReason: null,
        generatingIssueId: "issue-1",
        lastGeneratedAt: null,
        lastGeneratedByAgentId: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      generatingIssue: { id: "issue-1", identifier: "MVC-1", title: "Generate...", status: "todo", assigneeAgentId: "agent-1" },
    });
    const el = await renderCard();

    expect(el.textContent).toContain("Generating");
  });

  it("triggers generation and refetches the summary", async () => {
    projectsApiMock.getHermesSummary.mockResolvedValue({ summary: null, generatingIssue: null });
    projectsApiMock.generateHermesSummary.mockResolvedValue({
      summary: {
        id: "s-1",
        companyId: COMPANY_ID,
        projectId: PROJECT_ID,
        content: null,
        status: "generating",
        failureReason: null,
        generatingIssueId: "issue-1",
        lastGeneratedAt: null,
        lastGeneratedByAgentId: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      generatingIssue: { id: "issue-1", identifier: "MVC-1", title: "Generate...", status: "todo", assigneeAgentId: "agent-1" },
      alreadyGenerating: false,
    });
    const el = await renderCard();

    const generateButton = Array.from(el.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Generate a summary"),
    ) as HTMLButtonElement;

    await act(async () => {
      generateButton.click();
    });
    await flush();

    expect(projectsApiMock.generateHermesSummary).toHaveBeenCalledWith(PROJECT_ID, COMPANY_ID);
    expect(projectsApiMock.getHermesSummary).toHaveBeenCalledTimes(2);
  });
});
