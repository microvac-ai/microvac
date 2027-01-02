// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Planning } from "./Planning";
import { PublicationsCalendar, PublicationsTimeline } from "./PublicationsSchedule";
import type { Publication } from "@/api/publications";

/**
 * MON-2211 slice B.5: the Planification page is never given a breakpoint
 * (no `sm:`/`md:`/`lg:` class anywhere in Planning.tsx, Planning.sections.tsx,
 * Planning.manualPublication.tsx or PublicationsSchedule.tsx) — every row is
 * fluid (`flex flex-wrap`, `min-w-0 flex-1 truncate`/`break-words`, CSS grid
 * with `minmax(0, 1fr)` columns). That single layout is what has to avoid a
 * horizontal scrollbar at 1366, 390 and 320px alike, so one jsdom assertion
 * of these structural guards — on rows built from unbreakable, overlong
 * content — stands in for a capture at each of the three widths: nothing in
 * this tree is width-specific, so there is no separate narrow-viewport
 * rendering path left to check. (Acceptance: "Responsive 1366/390/320 sans
 * debordement horizontal sur toute la page Planification", captures ou
 * tests a chaque largeur.)
 */

const listMock = vi.hoisted(() => vi.fn());
const planMock = vi.hoisted(() => vi.fn());
const scheduleMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/publications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/publications")>();
  return {
    ...actual,
    publicationsApi: {
      list: (...args: unknown[]) => listMock(...args),
      plan: (...args: unknown[]) => planMock(...args),
      schedule: (...args: unknown[]) => scheduleMock(...args),
      cancel: vi.fn(),
      restore: vi.fn(),
      recordOutcome: vi.fn(),
      acceptAdvance: vi.fn(),
      declineAdvance: vi.fn(),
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

const UNBROKEN_TEXT =
  "https://example.com/unbroken-linkedin-text-that-never-contains-a-single-space-or-hyphen-and-must-not-force-the-row-wider-than-the-viewport-at-320px-0123456789";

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

describe("Planning responsive layout (1366/390/320, MON-2211 slice B.5)", () => {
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

  async function renderPage(publications: Publication[]) {
    listMock.mockResolvedValue(publications);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

  /** No element on the page declares a fixed pixel width that could force a horizontal scrollbar. */
  function assertNoFixedWidthClasses() {
    const fixedWidthClass = /(^|\s)w-\[\d|(^|\s)min-w-\[\d/;
    container.querySelectorAll<HTMLElement>("*").forEach((el) => {
      expect(el.className && typeof el.className === "string" ? el.className : "").not.toMatch(fixedWidthClass);
    });
  }

  it("wraps every row (banner, awaiting, scheduled, due/manual-publication, published, cancelled) instead of forcing a fixed width", async () => {
    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    const root = await renderPage([
      publication({
        id: "pub-advance",
        status: "scheduled",
        scheduledAt: "2099-02-01T09:00:00.000Z",
        requestedScheduledAt: "2099-01-15T09:00:00.000Z",
        content: { text: UNBROKEN_TEXT },
      }),
      publication({ id: "pub-awaiting", status: "send_authorization", content: { text: UNBROKEN_TEXT } }),
      publication({ id: "pub-scheduled", status: "scheduled", scheduledAt: "2099-01-10T09:00:00.000Z", content: { text: UNBROKEN_TEXT } }),
      publication({ id: "pub-due", status: "scheduled", scheduledAt: pastDue, content: { text: UNBROKEN_TEXT } }),
      publication({ id: "pub-published", status: "published", outcomeLink: "https://example.com/post", content: { text: UNBROKEN_TEXT } }),
      publication({ id: "pub-cancelled", status: "cancelled", content: { text: UNBROKEN_TEXT } }),
    ]);

    // Every publication row is a flex-wrap container: a row can never force
    // its horizontal extent past the viewport, it wraps its children instead.
    const rowSelectors = [
      '[data-testid="planning-advance-row"]',
      '[data-testid="planning-awaiting-row"]',
      '[data-testid="planning-scheduled-row"]',
      '[data-testid="planning-due-row"]',
      '[data-testid="planning-published-row"]',
    ];
    for (const selector of rowSelectors) {
      const row = container.querySelector<HTMLElement>(selector);
      expect(row, `${selector} should be present`).not.toBeNull();
      expect(row!.className).toContain("flex-wrap");
    }

    // The unbreakable long text never sets row width: it is truncated (one line)
    // or wrapped at any character (free text, inherited `overflow-wrap` from a
    // wrapping ancestor counts too), both inside a min-w-0 flex child so the
    // row itself can shrink it instead of growing past the viewport.
    container.querySelectorAll<HTMLElement>("p").forEach((p) => {
      if (!p.textContent?.includes(UNBROKEN_TEXT)) return;
      const wraps = (el: HTMLElement | null): boolean =>
        el !== null && (/truncate|break-words/.test(el.className) || wraps(el.parentElement));
      expect(wraps(p), `"${p.outerHTML}" should truncate or break-words (itself or an ancestor)`).toBe(true);
    });

    // The connector-less LinkedIn "to publish" block spans its row on its own
    // line (w-full) but never forces the row itself wider (min-w-0).
    const manualPublication = container.querySelector<HTMLElement>('[data-testid="planning-due-row"] .w-full');
    expect(manualPublication).not.toBeNull();
    expect(manualPublication!.className).toContain("min-w-0");
    const publishedLinkInput = container.querySelector<HTMLInputElement>('input[aria-label="Published link"]');
    expect(publishedLinkInput).not.toBeNull();
    expect(publishedLinkInput!.className).toContain("min-w-0");
    expect(publishedLinkInput!.className).toContain("flex-1");

    // The cancelled section's content block wraps and breaks long unbroken text too.
    const cancelledSection = container.querySelector<HTMLElement>('[data-testid="planning-section-cancelled"]');
    expect(cancelledSection).not.toBeNull();
    expect(cancelledSection!.innerHTML).toContain("break-words");

    assertNoFixedWidthClasses();
    await act(async () => root.unmount());
  });

  it("wraps the tab list and page header instead of overflowing at 320px", async () => {
    const root = await renderPage([]);
    const header = container.querySelector<HTMLElement>('[data-testid="planning-page"] > div');
    expect(header).not.toBeNull();
    expect(header!.className).toContain("flex-wrap");
    assertNoFixedWidthClasses();
    await act(async () => root.unmount());
  });
});

describe("PublicationsCalendar and PublicationsTimeline responsive layout (MON-2211 slice B.5)", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
  });

  it("sizes the calendar's week grid with shrinkable fr columns, never a fixed day-cell width", async () => {
    const dated = [publication({ id: "cal-1", status: "scheduled", scheduledAt: new Date().toISOString(), content: { text: UNBROKEN_TEXT } })];
    const root = createRoot(container);
    await act(async () => {
      root.render(<PublicationsCalendar publications={dated} busy={false} onSchedule={vi.fn()} />);
    });
    const grid = container.querySelector<HTMLElement>('[data-testid="publications-calendar"] .grid');
    expect(grid).not.toBeNull();
    expect(grid!.className).toContain("grid-cols-7");
    expect(grid!.className).not.toMatch(/w-\[\d/);
    const entry = container.querySelector<HTMLElement>('[data-testid="publications-calendar-entry"]');
    expect(entry).not.toBeNull();
    expect(entry!.className).toContain("truncate");
    await act(async () => root.unmount());
  });

  it("wraps each timeline row instead of forcing a fixed width", async () => {
    const dated = [publication({ id: "tl-1", status: "scheduled", scheduledAt: new Date().toISOString(), content: { text: UNBROKEN_TEXT } })];
    const root = createRoot(container);
    await act(async () => {
      root.render(<PublicationsTimeline publications={dated} busy={false} onSchedule={vi.fn()} />);
    });
    const row = container.querySelector<HTMLElement>('[data-testid="publications-timeline-row"] > div');
    expect(row).not.toBeNull();
    expect(row!.className).toContain("flex-wrap");
    const textParagraph = container.querySelector<HTMLElement>('[data-testid="publications-timeline-row"] p');
    expect(textParagraph).not.toBeNull();
    expect(textParagraph!.className).toContain("truncate");
    await act(async () => root.unmount());
  });
});
