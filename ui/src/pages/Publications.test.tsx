// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Publications } from "./Publications";
import type { Publication } from "@/api/publications";

const listMock = vi.hoisted(() => vi.fn());
const createMock = vi.hoisted(() => vi.fn());
const startValidationMock = vi.hoisted(() => vi.fn());
const approvePhaseMock = vi.hoisted(() => vi.fn());
const requestReworkMock = vi.hoisted(() => vi.fn());
const updateContentMock = vi.hoisted(() => vi.fn());
const authorizeSendMock = vi.hoisted(() => vi.fn());
const recordOutcomeMock = vi.hoisted(() => vi.fn());
const bulkDecideMock = vi.hoisted(() => vi.fn());
const bulkCreateMock = vi.hoisted(() => vi.fn());
const scheduleMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/publications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/publications")>();
  return {
    ...actual,
    publicationsApi: {
      list: (...args: unknown[]) => listMock(...args),
      create: (...args: unknown[]) => createMock(...args),
      startValidation: (...args: unknown[]) => startValidationMock(...args),
      approvePhase: (...args: unknown[]) => approvePhaseMock(...args),
      requestRework: (...args: unknown[]) => requestReworkMock(...args),
      updateContent: (...args: unknown[]) => updateContentMock(...args),
      authorizeSend: (...args: unknown[]) => authorizeSendMock(...args),
      recordOutcome: (...args: unknown[]) => recordOutcomeMock(...args),
      bulkDecide: (...args: unknown[]) => bulkDecideMock(...args),
      bulkCreate: (...args: unknown[]) => bulkCreateMock(...args),
      schedule: (...args: unknown[]) => scheduleMock(...args),
    },
  };
});

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", name: "Paperclip" },
  }),
}));

vi.mock("@/context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// react-resizable-panels needs a ResizeObserver, which jsdom does not implement.
class StubResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).ResizeObserver = StubResizeObserver;

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

function publication(overrides: Partial<Publication>): Publication {
  return {
    id: "pub-1",
    companyId: "company-1",
    type: "linkedin_text_media",
    status: "media_review",
    phaseApprovals: {},
    content: { text: "Hello world", mediaUrl: "https://cdn.example.com/photo.png" },
    scheduledAt: null,
    outcomeLink: null,
    version: 1,
    createdByAgentId: "agent-1",
    createdByUserId: null,
    createdByRunId: "run-1",
    createdAt: "2026-04-10T00:00:00.000Z",
    updatedAt: "2026-04-10T00:00:00.000Z",
    ...overrides,
  };
}

describe("Publications", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    createMock.mockResolvedValue(publication({}));
    startValidationMock.mockResolvedValue(publication({ status: "media_review" }));
    approvePhaseMock.mockResolvedValue(publication({ status: "editorial_review", phaseApprovals: { media_review: true } }));
    requestReworkMock.mockResolvedValue(publication({ status: "media_review", phaseApprovals: {} }));
    updateContentMock.mockResolvedValue(publication({ version: 2 }));
    authorizeSendMock.mockResolvedValue(publication({ status: "scheduled" }));
    bulkDecideMock.mockResolvedValue({ results: [] });
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  async function renderPage(client: QueryClient) {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Publications />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();
    return root;
  }

  function findButton(text: string): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll("button")).find((button) => button.textContent === text);
  }

  it("lists publications and shows the selected one with an inline media preview", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", content: { text: "First post", mediaUrl: "https://cdn.example.com/a.png" } }),
      publication({ id: "pub-2", type: "linkedin_text", content: { text: "Second post" }, status: "draft" }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    expect(container.textContent).toContain("First post");
    expect(container.textContent).toContain("Second post");
    expect(container.textContent).toContain("Select a publication to view its details.");

    const firstRow = container.querySelector('[data-testid="publication-row"]') as HTMLElement;
    await act(async () => {
      firstRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushReact();

    expect(container.querySelector("img")).toBeTruthy();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://cdn.example.com/a.png");

    await act(async () => root.unmount());
  });

  it("approves the current validation phase for the selected publication", async () => {
    listMock.mockResolvedValue([publication({ status: "media_review" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const row = container.querySelector('[data-testid="publication-row"]') as HTMLElement;
    await act(async () => { row.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const approveButton = findButton("Approve this phase");
    expect(approveButton).toBeTruthy();
    await act(async () => { approveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(approvePhaseMock).toHaveBeenCalledWith("company-1", "pub-1", 1, "media_review");

    await act(async () => root.unmount());
  });

  it("saves a direct content edit through the content-edit endpoint", async () => {
    listMock.mockResolvedValue([publication({ status: "draft" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const row = container.querySelector('[data-testid="publication-row"]') as HTMLElement;
    await act(async () => { row.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const editButton = findButton("Edit content directly");
    await act(async () => { editButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(textarea, "Updated body");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const saveButton = findButton("Save content");
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(updateContentMock).toHaveBeenCalledWith(
      "company-1",
      "pub-1",
      1,
      expect.objectContaining({ text: "Updated body" }),
    );

    await act(async () => root.unmount());
  });

  it("decides on a multi-selected batch of publications through the bulk decisions endpoint", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", status: "media_review", version: 1 }),
      publication({ id: "pub-2", status: "editorial_review", version: 2 }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const checkboxes = Array.from(container.querySelectorAll('[data-slot="checkbox"]')) as HTMLButtonElement[];
    expect(checkboxes).toHaveLength(2);
    await act(async () => {
      checkboxes[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      checkboxes[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushReact();

    expect(container.textContent).toContain("2 selected");
    const approveSelectionButton = findButton("Approve the selection");
    await act(async () => { approveSelectionButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(bulkDecideMock).toHaveBeenCalledWith("company-1", [
      { id: "pub-1", expectedVersion: 1, decision: "approve", phase: "media_review" },
      { id: "pub-2", expectedVersion: 2, decision: "approve", phase: "editorial_review" },
    ]);

    await act(async () => root.unmount());
  });

  it("shows the same validated and dated publications in the fil tab, regardless of the list status filter", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-scheduled", status: "scheduled", scheduledAt: "2027-01-10T09:00:00.000Z", content: { text: "Scheduled post" } }),
      publication({ id: "pub-published", status: "published", outcomeLink: "https://example.com/post", scheduledAt: "2026-02-01T09:00:00.000Z", content: { text: "Published post" } }),
      publication({ id: "pub-draft", status: "draft", content: { text: "Still a draft" } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const timelineTab = findButton("Timeline");
    expect(timelineTab).toBeTruthy();
    await act(async () => {
      timelineTab?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      timelineTab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      timelineTab?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
      timelineTab?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      timelineTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await flushReact();

    expect(container.querySelectorAll('[data-testid="publications-timeline-row"]')).toHaveLength(2);
    expect(container.textContent).toContain("Scheduled post");
    expect(container.textContent).toContain("Published post");
    expect(container.textContent).not.toContain("Still a draft");
    expect(container.textContent).toContain("Published");

    const calendarTab = findButton("Calendar");
    await act(async () => {
      calendarTab?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await flushReact();

    expect(container.querySelector('[data-testid="publications-calendar"]')).toBeTruthy();

    await act(async () => root.unmount());
  });
});
