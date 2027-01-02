// @vitest-environment jsdom

// Ported from ui/src/pages/Publications.test.tsx (MON-2245, suite of MON-2241,
// after MON-2244's port of the page itself). The original rendered the page
// against real Radix primitives (ui/src/components/ui/*) with `vi.mock`ed
// `publicationsApi` functions and a real react-query `QueryClientProvider`.
// The plugin page instead gets every hook (`useQuery`/`useMutation`/
// `useQueryClient`) from `@microvac/ui`, so no QueryClientProvider is needed,
// and every `api` call (GET/POST/PATCH) goes through the single fake HTTP
// facade in ./fake-ui.tsx: tests script `fake.responses` by path and assert
// on `fake.calls`, exactly like test/publications-api.test.ts already does,
// instead of mocking each `publicationsApi` function individually.
// Selectors switch from Radix structure to the fake's plain roles/testids
// (native `<select>`/`<input type="checkbox">`, `data-slot`, `data-testid`).
// `fake-ui.tsx`'s `TabsContent` renders unconditionally (no active-tab
// hiding), so both the List and Relecture (review) tabs are always in the
// DOM: the old `switchToListView()` tab dance is no longer needed.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Publications } from "../src/Publications.js";
import type { Publication, PublicationVerdict } from "../src/publications-api.js";
import { fake, fakeCompany, setLocale } from "./fake-ui.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const companyId = "c1";
const listPath = `/companies/${companyId}/publications`;
function verdictsPath(id: string): string {
  return `/companies/${companyId}/publications/${id}/verdicts`;
}

function publication(overrides: Partial<Publication>): Publication {
  return {
    id: "pub-1",
    companyId,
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
    companyId,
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

/** The most recent call to a given path, regardless of any later refetch a mutation's invalidation triggers. */
function lastCallTo(path: string) {
  return [...fake.calls].reverse().find((call) => call.path === path);
}

describe("Publications", () => {
  let container: HTMLElement;

  beforeEach(() => {
    fake.reset();
    fakeCompany.companyId = companyId;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
    setLocale("en");
  });

  async function flush() {
    for (let i = 0; i < 5; i += 1) await act(async () => await Promise.resolve());
  }

  async function renderPage(): Promise<Root> {
    const root = createRoot(container);
    await act(async () => { root.render(createElement(Publications)); });
    await flush();
    return root;
  }

  function findButton(text: string): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll("button")).find((button) => button.textContent === text);
  }

  async function selectFirstRow() {
    const row = container.querySelector('[data-testid="publication-row"]') as HTMLElement;
    await act(async () => { row.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();
  }

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("lists publications and shows the selected one with an inline media preview", async () => {
    fake.responses.set(listPath, [
      publication({ id: "pub-1", content: { text: "First post", media: "https://cdn.example.com/a.png" } }),
      publication({ id: "pub-2", type: "linkedin_text", content: { text: "Second post" }, status: "draft" }),
    ]);
    const root = await renderPage();

    expect(container.textContent).toContain("First post");
    expect(container.textContent).toContain("Second post");
    expect(container.textContent).toContain("Select a publication to view its details.");

    await selectFirstRow();

    expect(container.querySelector("img")).toBeTruthy();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://cdn.example.com/a.png");

    await act(async () => root.unmount());
  });

  it("approves the current review stage for the selected publication", async () => {
    fake.responses.set(listPath, [publication({ status: "media_review" })]);
    fake.responses.set(`/companies/${companyId}/publications/pub-1/approve`, publication({ status: "text_review", stageApprovals: { media: true } }));
    const root = await renderPage();

    await selectFirstRow();

    const approveButton = findButton("Approve this stage");
    expect(approveButton).toBeTruthy();
    await act(async () => { approveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    expect(lastCallTo(`/companies/${companyId}/publications/pub-1/approve`)).toEqual({
      method: "post",
      path: `/companies/${companyId}/publications/pub-1/approve`,
      body: { expectedVersion: 1, comment: undefined },
    });

    await act(async () => root.unmount());
  });

  it("requests a rework with a required comment that is kept for later", async () => {
    fake.responses.set(listPath, [publication({ status: "media_review" })]);
    fake.responses.set(`/companies/${companyId}/publications/pub-1/rework`, publication({ status: "media_review", stageApprovals: {} }));
    const root = await renderPage();

    await selectFirstRow();

    const reworkToggle = findButton("Request rework");
    await act(async () => { reworkToggle?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    const submitButton = findButton("Send back for retouching");
    expect(submitButton?.hasAttribute("disabled")).toBe(true);

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Please redo the photo"));
    await flush();

    expect(findButton("Send back for retouching")?.hasAttribute("disabled")).toBe(false);
    await act(async () => { findButton("Send back for retouching")?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    expect(lastCallTo(`/companies/${companyId}/publications/pub-1/rework`)).toEqual({
      method: "post",
      path: `/companies/${companyId}/publications/pub-1/rework`,
      body: { expectedVersion: 1, comment: "Please redo the photo" },
    });

    await act(async () => root.unmount());
  });

  it("rejects the current review stage with a required comment", async () => {
    fake.responses.set(listPath, [publication({ status: "media_review" })]);
    fake.responses.set(`/companies/${companyId}/publications/pub-1/reject`, publication({ status: "rejected" }));
    const root = await renderPage();

    await selectFirstRow();

    const rejectToggle = findButton("Reject");
    await act(async () => { rejectToggle?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Not usable, off brand"));
    await flush();

    const confirmButton = findButton("Confirm rejection");
    await act(async () => { confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    expect(lastCallTo(`/companies/${companyId}/publications/pub-1/reject`)).toEqual({
      method: "post",
      path: `/companies/${companyId}/publications/pub-1/reject`,
      body: { expectedVersion: 1, comment: "Not usable, off brand" },
    });

    await act(async () => root.unmount());
  });

  it("reopens a rejected publication", async () => {
    fake.responses.set(listPath, [publication({ status: "rejected" })]);
    fake.responses.set(`/companies/${companyId}/publications/pub-1/reopen`, publication({ status: "in_production" }));
    const root = await renderPage();

    await selectFirstRow();

    const reopenButton = findButton("Reopen");
    expect(reopenButton).toBeTruthy();
    await act(async () => { reopenButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    expect(lastCallTo(`/companies/${companyId}/publications/pub-1/reopen`)).toEqual({
      method: "post",
      path: `/companies/${companyId}/publications/pub-1/reopen`,
      body: { expectedVersion: 1, comment: undefined },
    });

    await act(async () => root.unmount());
  });

  it("names the publication type in plain words, in the list and in the details", async () => {
    fake.responses.set(listPath, [publication({ type: "linkedin_text", status: "text_review", content: { text: "Hello world" } })]);
    const root = await renderPage();

    await selectFirstRow();

    const typeBadges = Array.from(container.querySelectorAll('[data-slot="badge"]')).filter((badge) => badge.textContent === "LinkedIn text");
    expect(container.textContent).not.toContain("linkedin_text");
    expect(typeBadges).toHaveLength(2);

    await act(async () => root.unmount());
  });

  it("shows the send date of a scheduled publication, and hides it once an edit sent it back to production", async () => {
    const scheduledAt = "2027-01-05T09:00:00.000Z";
    fake.responses.set(listPath, [publication({ status: "scheduled", scheduledAt })]);
    const root = await renderPage();

    await selectFirstRow();
    expect(container.querySelector('[data-testid="publication-send-date"]')?.textContent).toContain("January 5, 2027");

    fake.responses.set(listPath, [publication({ status: "in_production", scheduledAt })]);
    await act(async () => { fake.publish(); });
    await flush();
    expect(container.querySelector('[data-testid="publication-send-date"]')).toBeNull();

    await act(async () => root.unmount());
  });

  it("writes dates in the language of the app, not of the browser", async () => {
    setLocale("fr");
    fake.responses.set(listPath, [publication({ status: "scheduled", scheduledAt: "2027-01-05T09:00:00.000Z" })]);
    fake.responses.set(verdictsPath("pub-1"), [verdict({ decision: "approve", createdAt: "2026-12-04T12:00:00.000Z" })]);
    const root = await renderPage();

    await selectFirstRow();

    expect(container.querySelector('[data-testid="publication-send-date"]')?.textContent).toContain("5 janvier 2027");
    expect(container.textContent).toContain("4 décembre 2026");

    await act(async () => root.unmount());
  });

  it("plans the send, with its date, for a publication awaiting authorization", async () => {
    fake.responses.set(listPath, [publication({ status: "send_authorization" })]);
    fake.responses.set(`/companies/${companyId}/publications/pub-1/plan`, publication({ status: "scheduled" }));
    const root = await renderPage();

    await selectFirstRow();

    const dateInput = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(dateInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(dateInput, "2027-03-01T10:00");
      dateInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    const planButton = findButton("Plan the send");
    await act(async () => { planButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    // 2027-03-01 is winter (CET, UTC+1): DST only starts on the last Sunday of March.
    // The value is interpreted as explicit Europe/Paris time (MON-2118), not the test runner's zone.
    expect(lastCallTo(`/companies/${companyId}/publications/pub-1/plan`)).toEqual({
      method: "post",
      path: `/companies/${companyId}/publications/pub-1/plan`,
      body: { expectedVersion: 1, scheduledAt: "2027-03-01T09:00:00.000Z" },
    });

    await act(async () => root.unmount());
  });

  it("shows a past rework/reject comment in the verdict history", async () => {
    fake.responses.set(listPath, [publication({ status: "rejected" })]);
    fake.responses.set(verdictsPath("pub-1"), [
      verdict({ id: "v-1", stage: "media", decision: "reject", comment: "Please redo the photo" }),
    ]);
    const root = await renderPage();

    await selectFirstRow();
    await flush();

    expect(container.textContent).toContain("Please redo the photo");
    expect(container.querySelectorAll('[data-testid="publication-verdict-row"]')).toHaveLength(1);

    await act(async () => root.unmount());
  });

  it("saves a direct content edit through the content-edit endpoint", async () => {
    fake.responses.set(listPath, [publication({ status: "draft", type: "linkedin_text", content: { text: "Hello world" } })]);
    fake.responses.set(`/companies/${companyId}/publications/pub-1/content`, publication({ version: 2 }));
    const root = await renderPage();

    await selectFirstRow();

    const editButton = findButton("Edit content directly");
    await act(async () => { editButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    await act(async () => setTextareaValue(textarea, "Updated body"));

    const saveButton = findButton("Save content");
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    const call = lastCallTo(`/companies/${companyId}/publications/pub-1/content`);
    expect(call?.method).toBe("patch");
    expect((call?.body as { content: { text: string } }).content).toMatchObject({ text: "Updated body" });

    await act(async () => root.unmount());
  });

  it("decides on a multi-selected batch of publications through the bulk decisions endpoint", async () => {
    fake.responses.set(listPath, [
      publication({ id: "pub-1", status: "media_review", version: 1 }),
      publication({ id: "pub-2", status: "text_review", version: 2 }),
    ]);
    fake.responses.set(`/companies/${companyId}/publications/decisions`, { results: [] });
    const root = await renderPage();

    const checkboxes = Array.from(container.querySelectorAll('[data-slot="checkbox"]')) as HTMLInputElement[];
    expect(checkboxes).toHaveLength(2);
    await act(async () => {
      checkboxes[0]!.click();
      checkboxes[1]!.click();
    });
    await flush();

    expect(container.textContent).toContain("2 selected");
    const approveSelectionButton = findButton("Approve the selection");
    await act(async () => { approveSelectionButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();

    expect(lastCallTo(`/companies/${companyId}/publications/decisions`)).toEqual({
      method: "post",
      path: `/companies/${companyId}/publications/decisions`,
      body: {
        decisions: [
          { id: "pub-1", expectedVersion: 1, decision: "approve" },
          { id: "pub-2", expectedVersion: 2, decision: "approve" },
        ],
      },
    });

    await act(async () => root.unmount());
  });

  // MON-2118: the fil/calendar views moved to the dedicated Planning page
  // (test/PublicationsSchedule.test.tsx carries the equivalent coverage there).
});
