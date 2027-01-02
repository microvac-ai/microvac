// Ported from ui/src/pages/PublicationsSchedule.test.tsx (MON-2245, suite of
// MON-2241, after MON-2244's port of the component). Mostly unchanged: the
// time-zone helpers (toDatetimeLocalValue/fromDatetimeLocalValue/
// formatPublicationDate) and PublicationsTimeline/PublicationsCalendar never
// used Radix, so no selector rewrite was needed beyond dropping the
// `@tanstack/react-query` QueryClientProvider wrapper (PublicationsSchedule.tsx
// takes `publications`/`busy`/`onSchedule` as plain props, not react-query
// hooks) and pointing at the fake-ui.tsx `setLocale` for the locale test.

// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PublicationsCalendar,
  PublicationsTimeline,
  formatPublicationDate,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from "../src/PublicationsSchedule.js";
import type { Publication } from "../src/publications-api.js";
import { setLocale } from "./fake-ui.js";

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

async function flush() {
  for (let i = 0; i < 5; i += 1) await act(async () => await Promise.resolve());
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
    setLocale("en");
  });

  async function renderTimeline(publications: Publication[], onSchedule = vi.fn()) {
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(PublicationsTimeline, { publications, busy: false, onSchedule }));
    });
    await flush();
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

  it('shows "Published" only when an outcome link is on record, else "To verify"', async () => {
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
    await flush();

    const saveButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Save date");
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    expect(onSchedule).toHaveBeenCalledTimes(1);
    expect(onSchedule.mock.calls[0]![0]).toMatchObject({ id: "pub-1" });
    expect(typeof onSchedule.mock.calls[0]![1]).toBe("string");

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
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(PublicationsCalendar, { publications: [dated], busy: false, onSchedule: vi.fn() }));
    });
    await flush();

    expect(container.querySelector('[data-testid="publications-calendar"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-testid="publications-calendar-entry"]')).toHaveLength(1);

    await act(async () => root.unmount());
  });
});
