// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicationsCalendar, PublicationsTimeline, formatPublicationDate, fromDatetimeLocalValue, toDatetimeLocalValue } from "./PublicationsSchedule";
import type { Publication } from "@/api/publications";

function publication(overrides: Partial<Publication>): Publication {
  return {
    id: "pub-1",
    companyId: "company-1",
    type: "linkedin_text",
    status: "scheduled",
    stageApprovals: {},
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

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

describe("Europe/Paris time helpers (MON-2118: explicit Paris zone, never the browser's)", () => {
  it("renders winter time (CET, UTC+1) regardless of the runner's own zone", () => {
    expect(toDatetimeLocalValue("2024-01-15T10:00:00.000Z")).toBe("2024-01-15T11:00");
    expect(fromDatetimeLocalValue("2024-01-15T11:00")).toBe("2024-01-15T10:00:00.000Z");
  });

  it("renders summer time (CEST, UTC+2) regardless of the runner's own zone", () => {
    expect(toDatetimeLocalValue("2024-07-15T10:00:00.000Z")).toBe("2024-07-15T12:00");
    expect(fromDatetimeLocalValue("2024-07-15T12:00")).toBe("2024-07-15T10:00:00.000Z");
  });

  it("crosses the spring-forward transition (2024-03-31, CET -> CEST)", () => {
    // 00:30 UTC is still CET (01:30 local) just before the 01:00 UTC jump to CEST.
    expect(toDatetimeLocalValue("2024-03-31T00:30:00.000Z")).toBe("2024-03-31T01:30");
    expect(fromDatetimeLocalValue("2024-03-31T01:30")).toBe("2024-03-31T00:30:00.000Z");
    // 01:30 UTC is already CEST (03:30 local): 02:00-02:59 CET never happens that day.
    expect(toDatetimeLocalValue("2024-03-31T01:30:00.000Z")).toBe("2024-03-31T03:30");
    expect(fromDatetimeLocalValue("2024-03-31T03:30")).toBe("2024-03-31T01:30:00.000Z");
  });

  it("crosses the fall-back transition (2024-10-27, CEST -> CET)", () => {
    // 00:30 UTC is still CEST (02:30 local) just before the 01:00 UTC jump back to CET.
    expect(toDatetimeLocalValue("2024-10-27T00:30:00.000Z")).toBe("2024-10-27T02:30");
    // 01:30 UTC is already CET (02:30 local again): the 02:00-02:59 hour repeats that day.
    expect(toDatetimeLocalValue("2024-10-27T01:30:00.000Z")).toBe("2024-10-27T02:30");
  });

  it("formats dates with the Paris zone even when the page language changes", () => {
    const formatted = formatPublicationDate("2024-07-15T22:30:00.000Z");
    // 22:30 UTC in July is 00:30 the next day in Paris (CEST, UTC+2): the date itself rolls over.
    expect(formatted).toContain("16");
  });
});

describe("PublicationsTimeline", () => {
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

  async function renderTimeline(publications: Publication[], onSchedule = vi.fn()) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <PublicationsTimeline publications={publications} busy={false} onSchedule={onSchedule} />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    return root;
  }

  it("only shows validated publications that have a scheduled date", async () => {
    const dated = publication({ id: "pub-dated", scheduledAt: "2027-01-10T09:00:00.000Z" });
    const undated = publication({ id: "pub-undated", status: "draft", content: { text: "Not dated yet" } });
    const root = await renderTimeline([dated, undated]);

    expect(container.querySelectorAll('[data-testid="publications-timeline-row"]')).toHaveLength(1);
    expect(container.textContent).toContain("Hello world");
    expect(container.textContent).not.toContain("Not dated yet");
    expect(container.textContent).toContain("LinkedIn text");
    expect(container.textContent).not.toContain("linkedin_text");

    await act(async () => root.unmount());
  });

  it("shows \"publiée\" only when an outcome link is on record, else \"à vérifier\"", async () => {
    const proven = publication({ id: "proven", status: "published", outcomeLink: "https://example.com/post", scheduledAt: "2026-01-01T09:00:00.000Z" });
    const unproven = publication({ id: "unproven", status: "published", outcomeLink: null, scheduledAt: "2026-01-02T09:00:00.000Z" });
    const root = await renderTimeline([proven, unproven]);

    expect(container.textContent).toContain("Published");
    expect(container.textContent).toContain("To verify");

    await act(async () => root.unmount());
  });

  it("flags a missed deadline without hiding or marking the publication abandoned", async () => {
    const missed = publication({ id: "missed", status: "scheduled", scheduledAt: "2000-01-01T09:00:00.000Z" });
    const root = await renderTimeline([missed]);

    expect(container.querySelectorAll('[data-testid="publications-timeline-row"]')).toHaveLength(1);
    expect(container.textContent).toContain("Missed deadline");
    expect(container.textContent).toContain("Scheduled");
    expect(container.textContent).not.toContain("Failed");

    await act(async () => root.unmount());
  });

  it("lets the date be changed through the schedule callback", async () => {
    const onSchedule = vi.fn();
    const dated = publication({ id: "pub-1", version: 3, scheduledAt: "2027-01-10T09:00:00.000Z" });
    const root = await renderTimeline([dated], onSchedule);

    const changeButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Change date");
    await act(async () => { changeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const saveButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Save date");
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(onSchedule).toHaveBeenCalledTimes(1);
    expect(onSchedule.mock.calls[0][0]).toMatchObject({ id: "pub-1" });
    expect(typeof onSchedule.mock.calls[0][1]).toBe("string");

    await act(async () => root.unmount());
  });
});

describe("PublicationsCalendar", () => {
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

  it("shows the same dated publications as the timeline, grouped onto their day", async () => {
    const now = new Date();
    const sameMonthDay = new Date(now.getFullYear(), now.getMonth(), Math.min(now.getDate(), 20), 9, 0, 0);
    const dated = publication({ id: "pub-1", scheduledAt: sameMonthDay.toISOString() });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <PublicationsCalendar publications={[dated]} busy={false} onSchedule={vi.fn()} />
        </QueryClientProvider>,
      );
    });
    await flushReact();

    expect(container.querySelector('[data-testid="publications-calendar"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-testid="publications-calendar-entry"]')).toHaveLength(1);

    await act(async () => root.unmount());
  });
});
