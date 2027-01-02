// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Planning } from "./Planning";
import type { Publication } from "@/api/publications";

const listMock = vi.hoisted(() => vi.fn());
const planMock = vi.hoisted(() => vi.fn());
const scheduleMock = vi.hoisted(() => vi.fn());
const cancelMock = vi.hoisted(() => vi.fn());
const restoreMock = vi.hoisted(() => vi.fn());
const outcomeMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/publications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/publications")>();
  return {
    ...actual,
    publicationsApi: {
      list: (...args: unknown[]) => listMock(...args),
      plan: (...args: unknown[]) => planMock(...args),
      schedule: (...args: unknown[]) => scheduleMock(...args),
      cancel: (...args: unknown[]) => cancelMock(...args),
      restore: (...args: unknown[]) => restoreMock(...args),
      recordOutcome: (...args: unknown[]) => outcomeMock(...args),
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

function publication(overrides: Partial<Publication>): Publication {
  return {
    id: "pub-1",
    companyId: "company-1",
    type: "linkedin_text",
    status: "send_authorization",
    stageApprovals: { text: true },
    content: { text: "Hello world" },
    scheduledAt: null,
    proposedAt: null,
    requestedScheduledAt: null,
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

describe("Planning", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    planMock.mockResolvedValue(publication({ status: "scheduled" }));
    scheduleMock.mockResolvedValue(publication({ status: "scheduled" }));
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  async function flushReact() {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
  }

  async function renderPage(client: QueryClient) {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Planning />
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

  it("shows the Planning page behind its own test id, with its sections", async () => {
    listMock.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    expect(container.querySelector('[data-testid="planning-page"]')).toBeTruthy();
    expect(container.textContent).toContain("Awaiting a date");
    expect(container.textContent).toContain("Scheduled");
    expect(container.textContent).toContain("Due today or late");
    expect(container.textContent).toContain("Published");

    await act(async () => root.unmount());
  });

  it("offers manual publication for due LinkedIn content", async () => {
    listMock.mockResolvedValue([publication({ status: "scheduled", scheduledAt: "2020-01-01T10:00:00Z", content: { text: "Complete text to publish" } })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    expect(container.textContent).toContain("To publish");
    expect(container.textContent).toContain("Complete text to publish");
    expect(findButton("Copy text")).toBeTruthy();
    expect(container.querySelector('input[aria-label="Published link"]')).toBeTruthy();
    await act(async () => root.unmount());
  });

  it("does not offer manual publication for future or connected channels", async () => {
    listMock.mockResolvedValue([
      publication({ id: "future", status: "scheduled", scheduledAt: "2099-01-01T10:00:00Z" }),
      publication({ id: "connected", type: "bluesky_text", status: "scheduled", scheduledAt: "2020-01-01T10:00:00Z" }),
    ]);
    const root = await renderPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    expect(findButton("Copy text")).toBeUndefined();
    expect(container.querySelector('input[aria-label="Published link"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it("copies the text and records the published link, showing server link validation", async () => {
    let item = publication({ status: "scheduled", version: 3, scheduledAt: "2020-01-01T10:00:00Z", content: { text: "Complete\npost" } });
    listMock.mockImplementation(async () => [item]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    outcomeMock.mockRejectedValueOnce({ status: 400, body: { error: "Validation error", details: [{ path: ["link"], message: "Publication link must be a valid URL" }] } });
    outcomeMock.mockImplementationOnce(async () => { item = { ...item, status: "published", outcomeLink: "https://example.com/post", version: 4 }; return item; });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await act(async () => { findButton("Copy text")?.click(); });
    expect(writeText).toHaveBeenCalledWith("Complete\npost");
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Published link"]')!;
    async function enter(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await enter("invalid");
    await act(async () => { findButton("Record publication")?.click(); });
    await flushReact();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Enter a valid publication URL");
    await enter("https://example.com/post");
    await act(async () => { findButton("Record publication")?.click(); });
    await flushReact();
    await flushReact();
    expect(outcomeMock).toHaveBeenLastCalledWith("company-1", "pub-1", 3, "published", "https://example.com/post");
    expect(container.querySelector('[data-testid="planning-section-published"]')?.textContent).toContain("Complete");
    await act(async () => root.unmount());
  });

  it("sorts publications into their section by pipeline status", async () => {
    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    listMock.mockResolvedValue([
      publication({ id: "pub-awaiting", status: "send_authorization", content: { text: "Awaiting content" } }),
      publication({ id: "pub-scheduled", status: "scheduled", scheduledAt: "2099-01-10T09:00:00.000Z", content: { text: "Scheduled content" } }),
      publication({ id: "pub-due", status: "scheduled", scheduledAt: pastDue, content: { text: "Overdue content" } }),
      publication({ id: "pub-published", status: "published", outcomeLink: "https://example.com/post", content: { text: "Published content" } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    expect(container.querySelectorAll('[data-testid="planning-awaiting-row"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="planning-scheduled-row"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="planning-due-row"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="planning-published-row"]')).toHaveLength(1);
    expect(container.textContent).toContain("Awaiting content");
    expect(container.textContent).toContain("Scheduled content");
    expect(container.textContent).toContain("Overdue content");
    expect(container.textContent).toContain("Published content");

    await act(async () => root.unmount());
  });

  it("moves a cancelled publication to its section and restores it awaiting a date", async () => {
    let item = publication({ version: 3, content: { text: "A complete publication" } });
    listMock.mockImplementation(async () => [item]);
    cancelMock.mockImplementation(async () => { item = { ...item, status: "cancelled", version: 4 }; return item; });
    restoreMock.mockImplementation(async () => { item = { ...item, status: "send_authorization", version: 5 }; return item; });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const cancel = findButton("Cancel publication");
    expect(cancel).toBeTruthy();
    await act(async () => { cancel?.click(); });
    await flushReact();
    await flushReact();
    expect(cancelMock).toHaveBeenCalledWith("company-1", "pub-1", 3);
    expect(container.querySelector('[data-testid="planning-section-cancelled"]')?.textContent).toContain("A complete publication");
    const restore = findButton("Restore");
    expect(restore).toBeTruthy();
    await act(async () => { restore?.click(); });
    await flushReact();
    await flushReact();
    expect(restoreMock).toHaveBeenCalledWith("company-1", "pub-1", 4);
    expect(container.querySelector('[data-testid="planning-section-awaiting-date"]')?.textContent).toContain("A complete publication");
    await act(async () => root.unmount());
  });

  it("shows a cancellation failure without removing the content", async () => {
    listMock.mockResolvedValue([publication({ content: { text: "Still awaiting a date" } })]);
    cancelMock.mockRejectedValueOnce(new Error("Request failed"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await act(async () => { findButton("Cancel publication")?.click(); });
    await flushReact();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="planning-section-awaiting-date"]')?.textContent).toContain("Still awaiting a date");
    await act(async () => root.unmount());
  });

  it("confirms a proposed date in one click, through /plan", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", status: "send_authorization", proposedAt: "2027-02-01T09:00:00.000Z", version: 3 }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const confirmButton = findButton("Confirm");
    expect(confirmButton).toBeTruthy();
    await act(async () => { confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(planMock).toHaveBeenCalledWith("company-1", "pub-1", 3, "2027-02-01T09:00:00.000Z");

    await act(async () => root.unmount());
  });

  it("confirms a checked batch of proposals at once", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", status: "send_authorization", proposedAt: "2027-02-01T09:00:00.000Z", version: 1 }),
      publication({ id: "pub-2", status: "send_authorization", proposedAt: "2027-02-02T09:00:00.000Z", version: 2 }),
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
    const confirmSelection = findButton("Confirm the selection");
    await act(async () => { confirmSelection?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(planMock).toHaveBeenCalledWith("company-1", "pub-1", 1, "2027-02-01T09:00:00.000Z");
    expect(planMock).toHaveBeenCalledWith("company-1", "pub-2", 2, "2027-02-02T09:00:00.000Z");

    await act(async () => root.unmount());
  });

  it("postpones a scheduled publication to a later date via PATCH /schedule", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", status: "scheduled", scheduledAt: "2099-01-10T09:00:00.000Z", version: 5, content: { text: "Scheduled content" } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const postponeButton = findButton("Postpone");
    expect(postponeButton).toBeTruthy();
    await act(async () => { postponeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const input = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "2099-01-15T10:00");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushReact();

    const saveButton = findButton("Save date");
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(scheduleMock).toHaveBeenCalledWith("company-1", "pub-1", 5, expect.stringContaining("2099-01-15"));

    await act(async () => root.unmount());
  });

  it("advances a scheduled publication to an earlier date directly, as a human, via PATCH /schedule", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", status: "scheduled", scheduledAt: "2099-01-10T09:00:00.000Z", version: 5, content: { text: "Scheduled content" } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const advanceButton = findButton("Advance");
    expect(advanceButton).toBeTruthy();
    await act(async () => { advanceButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const input = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "2099-01-05T10:00");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushReact();

    const saveButton = findButton("Save date");
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(scheduleMock).toHaveBeenCalledWith("company-1", "pub-1", 5, expect.stringContaining("2099-01-05"));

    await act(async () => root.unmount());
  });

  it("shows the same validated and dated publications in the fil tab, regardless of section", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-scheduled", status: "scheduled", scheduledAt: "2099-01-10T09:00:00.000Z", content: { text: "Scheduled post" } }),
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

    expect(container.querySelectorAll('[data-testid="publications-timeline-row"]')).toHaveLength(1);
    expect(container.textContent).toContain("Scheduled post");
    expect(container.textContent).not.toContain("Still a draft");

    await act(async () => root.unmount());
  });
});
