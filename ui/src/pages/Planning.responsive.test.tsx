// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Planning } from "./Planning";
import type { Publication } from "@/api/publications";

/**
 * Proof that the whole Planification page stays free of horizontal overflow
 * at 1366 (laptop), 390 (phone) and 320px (smallest supported phone) —
 * MON-2211-5, last slice of MON-2118/MON-2100.
 *
 * jsdom never runs layout: scrollWidth/clientWidth/getBoundingClientRect are
 * always 0, so no assertion here can measure a real overflow at a given
 * width. The proof is structural instead, the same convention
 * CaseDetail.mobile.test.tsx and mobile-collections-responsive.test.tsx use:
 * every row that can hold long or locale-variable content either wraps
 * (flex-wrap) or shrinks/clips (min-w-0, truncate, break-words) rather than
 * forcing an ancestor wider than the viewport. This page uses no
 * width-specific Tailwind breakpoint (no sm:/md: class), so those guarantees
 * hold identically at 1366, 390 and 320px — there is no media query that
 * could behave differently between the three.
 */

const listMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/publications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/publications")>();
  return {
    ...actual,
    publicationsApi: {
      ...actual.publicationsApi,
      list: (...args: unknown[]) => listMock(...args),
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

// An unbroken token long enough to overflow a 320px-wide row if nothing
// clips or wraps it (no spaces for the browser's default word-wrap to use).
const UNBROKEN_TEXT = `Unbroken${"x".repeat(80)}Content`;

describe("Planning responsive layout (1366/390/320)", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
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

  it("wraps the view-switch tab strip instead of letting it overflow the page", async () => {
    listMock.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const tabsRoot = container.querySelector('[data-slot="tabs"]');
    expect(tabsRoot?.className).toContain("min-w-0");
    expect(tabsRoot?.className).toContain("max-w-full");

    const tabsList = container.querySelector('[data-slot="tabs-list"]');
    const scrollWrapper = tabsList?.parentElement;
    expect(scrollWrapper?.className).toContain("overflow-x-auto");
    expect(scrollWrapper?.className).toContain("max-w-full");

    await act(async () => root.unmount());
  });

  it("wraps the advance-request banner row so it cannot force a horizontal scrollbar", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const evenLater = new Date(Date.now() + 2 * 86_400_000).toISOString();
    listMock.mockResolvedValue([
      publication({
        id: "pub-advance",
        status: "scheduled",
        scheduledAt: future,
        requestedScheduledAt: evenLater,
        content: { text: UNBROKEN_TEXT },
      }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const row = container.querySelector('[data-testid="planning-advance-row"]');
    expect(row).toBeTruthy();
    expect(row!.className).toContain("flex-wrap");
    const textHolder = row!.querySelector("p");
    expect(textHolder?.className).toContain("min-w-0");
    expect(textHolder?.className).toContain("truncate");

    await act(async () => root.unmount());
  });

  it("wraps awaiting/scheduled/due-or-late rows and clips their unbroken content instead of overflowing", async () => {
    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    const farFuture = "2099-01-10T09:00:00.000Z";
    listMock.mockResolvedValue([
      publication({ id: "pub-awaiting", status: "send_authorization", content: { text: UNBROKEN_TEXT } }),
      publication({ id: "pub-scheduled", status: "scheduled", scheduledAt: farFuture, content: { text: UNBROKEN_TEXT } }),
      publication({ id: "pub-due", status: "scheduled", scheduledAt: pastDue, content: { text: UNBROKEN_TEXT } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    for (const testId of ["planning-awaiting-row", "planning-scheduled-row", "planning-due-row"]) {
      const row = container.querySelector(`[data-testid="${testId}"]`);
      expect(row, testId).toBeTruthy();
      expect(row!.className, testId).toContain("flex-wrap");
      // The clipped holder is the deepest element carrying the text (a <p>
      // here): an ancestor wrapper can legitimately carry only "min-w-0"
      // while the actual "truncate" sits on the <p> itself.
      const clipped = Array.from(row!.querySelectorAll("p")).find((el) => el.textContent?.includes(UNBROKEN_TEXT));
      expect(clipped, testId).toBeTruthy();
      expect(clipped!.className, testId).toContain("truncate");
      expect(clipped!.closest(".min-w-0"), testId).toBeTruthy();
    }

    await act(async () => root.unmount());
  });

  it("wraps the cancelled-section row and relies on break-words, not truncate, for its multi-line content", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-cancelled", status: "cancelled", content: { text: UNBROKEN_TEXT } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    const section = container.querySelector('[data-testid="planning-section-cancelled"]');
    const row = section?.querySelector("li");
    expect(row?.className).toContain("flex-wrap");
    const textHolder = Array.from(row?.querySelectorAll("div") ?? []).find((el) => el.textContent?.includes(UNBROKEN_TEXT));
    expect(textHolder?.className).toContain("min-w-0");
    expect(textHolder?.className).toContain("break-words");

    await act(async () => root.unmount());
  });

  it("wraps the calendar's month-navigation row instead of overflowing at narrow widths", async () => {
    listMock.mockResolvedValue([
      publication({ id: "pub-1", status: "scheduled", scheduledAt: "2099-01-10T09:00:00.000Z", content: { text: "Scheduled content" } }),
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    await act(async () => {
      const calendarTab = findButton("Calendar");
      calendarTab?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      calendarTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await flushReact();

    const previousButton = findButton("Previous month");
    expect(previousButton).toBeTruthy();
    const navRow = previousButton!.parentElement;
    expect(navRow?.className).toContain("flex-wrap");

    await act(async () => root.unmount());
  });
});
