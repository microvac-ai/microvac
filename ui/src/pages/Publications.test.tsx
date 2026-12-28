// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/i18n";
import { Publications } from "./Publications";
import type { Publication, PublicationVerdict } from "@/api/publications";

const listMock = vi.hoisted(() => vi.fn());
const listVerdictsMock = vi.hoisted(() => vi.fn());
const createMock = vi.hoisted(() => vi.fn());
const startValidationMock = vi.hoisted(() => vi.fn());
const approveMock = vi.hoisted(() => vi.fn());
const reworkMock = vi.hoisted(() => vi.fn());
const rejectMock = vi.hoisted(() => vi.fn());
const reopenMock = vi.hoisted(() => vi.fn());
const updateContentMock = vi.hoisted(() => vi.fn());
const planMock = vi.hoisted(() => vi.fn());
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
      listVerdicts: (...args: unknown[]) => listVerdictsMock(...args),
      create: (...args: unknown[]) => createMock(...args),
      startValidation: (...args: unknown[]) => startValidationMock(...args),
      approve: (...args: unknown[]) => approveMock(...args),
      rework: (...args: unknown[]) => reworkMock(...args),
      reject: (...args: unknown[]) => rejectMock(...args),
      reopen: (...args: unknown[]) => reopenMock(...args),
      updateContent: (...args: unknown[]) => updateContentMock(...args),
      plan: (...args: unknown[]) => planMock(...args),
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
    stageApprovals: {},
    content: { text: "Hello world", media: "https://cdn.example.com/photo.png" },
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

function verdict(overrides: Partial<PublicationVerdict>): PublicationVerdict {
  return {
    id: "verdict-1",
    companyId: "company-1",
    publicationId: "pub-1",
    stage: "media",
    publicationVersion: 1,
    decision: "reject",
    comment: null,
    contentSnapshot: {},
    actorType: "user",
    actorUserId: "user-1",
    actorAgentId: null,
    runId: null,
    createdAt: "2026-04-10T00:00:00.000Z",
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
    approveMock.mockResolvedValue(publication({ status: "text_review", stageApprovals: { media: true } }));
    reworkMock.mockResolvedValue(publication({ status: "media_review", stageApprovals: {} }));
    rejectMock.mockResolvedValue(publication({ status: "rejected" }));
    reopenMock.mockResolvedValue(publication({ status: "in_production" }));
    updateContentMock.mockResolvedValue(publication({ version: 2 }));
    planMock.mockResolvedValue(publication({ status: "scheduled" }));
    bulkDecideMock.mockResolvedValue({ results: [] });
    listVerdictsMock.mockResolvedValue([]);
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

  // MON-2096: Relecture (review) is now the Publications page's default tab, so
  // these pre-existing tests — written against the List tab — switch to it
  // first. Radix's Tabs trigger listens for pointer events, not a plain click.
  async function switchToListView() {
    const tab = findButton("List") ?? findButton("Liste");
    await act(async () => {
      tab?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      tab?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
      tab?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      tab?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await flushReact();
  }

  async function selectFirstRow() {
    const row = container.querySelector('[data-testid="publication-row"]') as HTMLElement;
    await act(async () => { row.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();
  }

  it("lists publications and shows the selected one with an inline media preview", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", content: { text: "First post", media: "https://cdn.example.com/a.png" } }),
      publication({ id: "pub-2", type: "linkedin_text", content: { text: "Second post" }, status: "draft" }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    expect(container.textContent).toContain("First post");
    expect(container.textContent).toContain("Second post");
    expect(container.textContent).toContain("Select a publication to view its details.");

    await selectFirstRow();

    expect(container.querySelector("img")).toBeTruthy();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://cdn.example.com/a.png");

    await act(async () => root.unmount());
  });

  it("approves the current review stage for the selected publication", async () => {
    listMock.mockResolvedValue([publication({ status: "media_review" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

    const approveButton = findButton("Approve this stage");
    expect(approveButton).toBeTruthy();
    await act(async () => { approveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(approveMock).toHaveBeenCalledWith("company-1", "pub-1", 1);

    await act(async () => root.unmount());
  });

  it("requests a rework with a required comment that is kept for later", async () => {
    listMock.mockResolvedValue([publication({ status: "media_review" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

    const reworkToggle = findButton("Request rework");
    await act(async () => { reworkToggle?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const submitButton = findButton("Send back for retouching");
    expect(submitButton?.hasAttribute("disabled")).toBe(true);

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(textarea, "Please redo the photo");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushReact();

    expect(submitButton?.hasAttribute("disabled")).toBe(false);
    await act(async () => { submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(reworkMock).toHaveBeenCalledWith("company-1", "pub-1", 1, "Please redo the photo");

    await act(async () => root.unmount());
  });

  it("rejects the current review stage with a required comment", async () => {
    listMock.mockResolvedValue([publication({ status: "media_review" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

    const rejectToggle = findButton("Reject");
    await act(async () => { rejectToggle?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(textarea, "Not usable, off brand");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushReact();

    const confirmButton = findButton("Confirm rejection");
    await act(async () => { confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(rejectMock).toHaveBeenCalledWith("company-1", "pub-1", 1, "Not usable, off brand");

    await act(async () => root.unmount());
  });

  it("reopens a rejected publication", async () => {
    listMock.mockResolvedValue([publication({ status: "rejected" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

    const reopenButton = findButton("Reopen");
    expect(reopenButton).toBeTruthy();
    await act(async () => { reopenButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(reopenMock).toHaveBeenCalledWith("company-1", "pub-1", 1);

    await act(async () => root.unmount());
  });

  it("names the publication type in plain words, in the list and in the details", async () => {
    listMock.mockResolvedValue([publication({ type: "linkedin_text", status: "text_review", content: { text: "Hello world" } })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

    expect(container.textContent).not.toContain("linkedin_text");
    expect(container.textContent?.match(/LinkedIn text/g)).toHaveLength(2);

    await act(async () => root.unmount());
  });

  it("shows the send date of a scheduled publication, and hides it once an edit sent it back to production", async () => {
    const scheduledAt = "2027-01-05T09:00:00.000Z";
    listMock.mockResolvedValue([publication({ status: "scheduled", scheduledAt })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();
    expect(container.querySelector('[data-testid="publication-send-date"]')?.textContent).toContain("January 5, 2027");

    listMock.mockResolvedValue([publication({ status: "in_production", scheduledAt })]);
    await act(async () => { await client.invalidateQueries(); });
    await flushReact();
    expect(container.querySelector('[data-testid="publication-send-date"]')).toBeNull();

    await act(async () => root.unmount());
  });

  it("writes dates in the language of the app, not of the browser", async () => {
    setLocale("fr");
    try {
      listMock.mockResolvedValue([publication({ status: "scheduled", scheduledAt: "2027-01-05T09:00:00.000Z" })]);
      listVerdictsMock.mockResolvedValue([verdict({ decision: "approve", createdAt: "2026-12-04T12:00:00.000Z" })]);
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const root = await renderPage(client);
    await switchToListView();

      await selectFirstRow();

      expect(container.querySelector('[data-testid="publication-send-date"]')?.textContent).toContain("5 janvier 2027");
      expect(container.textContent).toContain("4 décembre 2026");

      await act(async () => root.unmount());
    } finally {
      setLocale("en");
    }
  });

  it("plans the send, with its date, for a publication awaiting authorization", async () => {
    listMock.mockResolvedValue([publication({ status: "send_authorization" })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

    const dateInput = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(dateInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(dateInput, "2027-03-01T10:00");
      dateInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushReact();

    const planButtons = Array.from(container.querySelectorAll("button")).filter((button) => button.textContent === "Plan the send");
    await act(async () => { planButtons[planButtons.length - 1]?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(planMock).toHaveBeenCalledWith("company-1", "pub-1", 1, new Date("2027-03-01T10:00").toISOString());

    await act(async () => root.unmount());
  });

  it("shows a past rework/reject comment in the verdict history", async () => {
    listMock.mockResolvedValue([publication({ status: "rejected" })]);
    listVerdictsMock.mockResolvedValue([
      verdict({ id: "v-1", stage: "media", decision: "reject", comment: "Please redo the photo" }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();
    await flushReact();

    expect(container.textContent).toContain("Please redo the photo");
    expect(container.querySelectorAll('[data-testid="publication-verdict-row"]')).toHaveLength(1);

    await act(async () => root.unmount());
  });

  it("saves a direct content edit through the content-edit endpoint", async () => {
    listMock.mockResolvedValue([publication({ status: "draft", type: "linkedin_text", content: { text: "Hello world" } })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

    await selectFirstRow();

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
      publication({ id: "pub-2", status: "text_review", version: 2 }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    await switchToListView();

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
      { id: "pub-1", expectedVersion: 1, decision: "approve" },
      { id: "pub-2", expectedVersion: 2, decision: "approve" },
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
    await switchToListView();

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
