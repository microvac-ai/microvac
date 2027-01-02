// @vitest-environment jsdom

// Ported from ui/src/pages/PublicationsLotReview.test.tsx (MON-2245, suite of
// MON-2241, after MON-2244's port of the component). The original wrapped the
// page in a real @tanstack/react-query QueryClientProvider and `vi.mock`ed
// `publicationsApi.listVerdicts` directly. The plugin gets `useQueries` from
// `@microvac/ui` (backed by fake-ui.tsx's own `useQuery`/`fake.responses`), so
// no QueryClientProvider is needed and `listVerdicts` is scripted the same way
// test/publications-api.test.ts already does: `fake.responses.set(path, ...)`
// for the verdicts GET, keyed per publication id.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicationsLotReview } from "../src/PublicationsLotReview.js";
import type { Publication, PublicationItemResult, PublicationVerdict } from "../src/publications-api.js";
import { fake } from "./fake-ui.js";

const companyId = "company-1";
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
    content: { text: "Hello world", media: "https://cdn.example.com/photo.png", lotKey: "lot-2026-12-27" },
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
    decision: "rework",
    comment: "Please redo the photo",
    contentSnapshot: {},
    actorType: "user",
    actorUserId: "user-1",
    actorAgentId: null,
    runId: null,
    createdAt: "2026-04-10T00:00:00.000Z",
    ...overrides,
  };
}

describe("PublicationsLotReview", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    fake.reset();
    container = document.createElement("div");
    document.body.appendChild(container);
    window.localStorage.clear();
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  async function flushReact() {
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      });
    }
  }

  async function render(
    publications: Publication[],
    overrides: Partial<{
      onSubmitDecisions: (decisions: unknown) => Promise<{ results: PublicationItemResult<Publication>[] }>;
      onUpdateContent: (item: Publication, content: Record<string, unknown>) => Promise<Publication>;
    }> = {},
  ) {
    for (const item of publications) if (!fake.responses.has(verdictsPath(item.id))) fake.responses.set(verdictsPath(item.id), []);
    const onSubmitDecisions = overrides.onSubmitDecisions ?? vi.fn().mockResolvedValue({ results: [] });
    const onUpdateContent = overrides.onUpdateContent ?? vi.fn().mockResolvedValue(publications[0]);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <PublicationsLotReview
          companyId={companyId}
          publications={publications}
          busy={false}
          onSubmitDecisions={onSubmitDecisions as never}
          onUpdateContent={onUpdateContent}
        />,
      );
    });
    await flushReact();
    await flushReact();
    return { root, onSubmitDecisions, onUpdateContent };
  }

  function findButton(text: string): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll("button")).find((button) => button.textContent === text);
  }

  function cardFor(id: string): HTMLElement {
    return container.querySelector(`[data-testid="lot-review-card"][data-publication-id="${id}"]`) as HTMLElement;
  }

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("shows every publication of a lot side by side with its judged stage", async () => {
    const items = [
      publication({ id: "pub-1", content: { text: "First", media: "https://cdn.example.com/a.png", lotKey: "lot-1" } }),
      publication({ id: "pub-2", content: { text: "Second", media: "https://cdn.example.com/b.mp4", lotKey: "lot-1" } }),
    ];
    const { root } = await render(items);

    expect(container.querySelectorAll('[data-testid="lot-review-card"]')).toHaveLength(2);
    expect(cardFor("pub-1").querySelector("input")?.getAttribute("value")).toBe("https://cdn.example.com/a.png");
    expect(cardFor("pub-1").textContent).toContain("Image");
    expect(cardFor("pub-2").textContent).toContain("Video");

    await act(async () => root.unmount());
  });

  it("requires a comment before a correction or rejection can be sent", async () => {
    const items = [publication({})];
    const { root } = await render(items);

    const card = cardFor("pub-1");
    const correctButton = Array.from(card.querySelectorAll("button")).find((b) => b.textContent?.includes("Correct"));
    await act(async () => { correctButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    const sendButton = findButton("Send only these 1 decisions");
    expect(sendButton?.hasAttribute("disabled")).toBe(true);

    const textarea = card.querySelector(`#lot-comment-pub-1`) as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Fix the headline"));
    await flushReact();

    expect(findButton("Send only these 1 decisions")?.hasAttribute("disabled")).toBe(false);

    await act(async () => root.unmount());
  });

  it("shows the approve-all button only until a decision is made, then the two partial-send buttons", async () => {
    const items = [publication({ id: "pub-1" }), publication({ id: "pub-2" })];
    const { root } = await render(items);

    expect(findButton("I've seen it all, it's all good")).toBeTruthy();
    expect(findButton("Approve the other 2 and send")).toBeFalsy();

    const approveButton = Array.from(cardFor("pub-1").querySelectorAll("button")).find((b) => b.textContent === "Approve");
    await act(async () => { approveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(findButton("I've seen it all, it's all good")).toBeFalsy();
    expect(findButton("Send only these 1 decisions")).toBeTruthy();
    expect(findButton("Approve the other 1 and send")).toBeTruthy();

    await act(async () => root.unmount());
  });

  it("approves the whole lot with no decisions set", async () => {
    const items = [publication({ id: "pub-1", version: 3 }), publication({ id: "pub-2", version: 5 })];
    const onSubmitDecisions = vi.fn().mockResolvedValue({
      results: [
        { id: "pub-1", ok: true, publication: items[0] },
        { id: "pub-2", ok: true, publication: items[1] },
      ],
    });
    const { root } = await render(items, { onSubmitDecisions });

    const approveAll = findButton("I've seen it all, it's all good");
    await act(async () => { approveAll?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(onSubmitDecisions).toHaveBeenCalledWith([
      { id: "pub-1", expectedVersion: 3, decision: "approve" },
      { id: "pub-2", expectedVersion: 5, decision: "approve" },
    ]);

    await act(async () => root.unmount());
  });

  it("sends only the decided items when asked to", async () => {
    const items = [publication({ id: "pub-1", version: 1 }), publication({ id: "pub-2", version: 1 })];
    const onSubmitDecisions = vi.fn().mockResolvedValue({ results: [{ id: "pub-1", ok: true, publication: items[0] }] });
    const { root } = await render(items, { onSubmitDecisions });

    const rejectButton = Array.from(cardFor("pub-1").querySelectorAll("button")).find((b) => b.textContent === "Reject");
    await act(async () => { rejectButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();
    const textarea = cardFor("pub-1").querySelector("#lot-comment-pub-1") as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Off brand"));
    await flushReact();

    const sendOnly = findButton("Send only these 1 decisions");
    await act(async () => { sendOnly?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();
    await flushReact();

    expect(onSubmitDecisions).toHaveBeenCalledWith([
      { id: "pub-1", expectedVersion: 1, decision: "reject", comment: "Off brand" },
    ]);

    await act(async () => root.unmount());
  });

  it("keeps a failed item's draft and shows which content was not saved, while clearing the succeeded ones", async () => {
    const items = [publication({ id: "pub-1", version: 1 }), publication({ id: "pub-2", version: 1 })];
    const onSubmitDecisions = vi.fn().mockResolvedValue({
      results: [
        { id: "pub-1", ok: true, publication: items[0] },
        { id: "pub-2", ok: false, error: "Version conflict: this content changed since you opened it" },
      ],
    });
    const { root } = await render(items, { onSubmitDecisions });

    const approveAll = findButton("I've seen it all, it's all good");
    await act(async () => { approveAll?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("1 item(s) not saved");
    expect(cardFor("pub-2").textContent).toContain("Version conflict: this content changed since you opened it");

    await act(async () => root.unmount());
  });

  it("keeps an unsent draft across a remount of the page", async () => {
    const items = [publication({ id: "pub-1" })];
    const { root } = await render(items);

    const correctButton = Array.from(cardFor("pub-1").querySelectorAll("button")).find((b) => b.textContent?.includes("Correct"));
    await act(async () => { correctButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();
    const textarea = cardFor("pub-1").querySelector("#lot-comment-pub-1") as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Needs another pass"));
    await flushReact();
    await act(async () => root.unmount());

    const { root: root2 } = await render(items);
    expect((cardFor("pub-1").querySelector("#lot-comment-pub-1") as HTMLTextAreaElement)?.value).toBe("Needs another pass");
    const correctButtonAgain = Array.from(cardFor("pub-1").querySelectorAll("button")).find((b) => b.textContent?.includes("Correct"));
    expect(correctButtonAgain?.getAttribute("aria-pressed")).toBe("true");

    await act(async () => root2.unmount());
  });

  it("shows the previous correction comment and whether the content changed since", async () => {
    const items = [publication({ id: "pub-1", content: { text: "Hello", media: "https://cdn.example.com/old.png", lotKey: "lot-1" } })];
    fake.responses.set(verdictsPath("pub-1"), [
      verdict({ comment: "Please redo the photo", contentSnapshot: { media: "https://cdn.example.com/old.png" } }),
    ]);
    const { root } = await render(items);

    expect(cardFor("pub-1").textContent).toContain("Previous comment");
    expect(cardFor("pub-1").textContent).toContain("Please redo the photo");
    expect(cardFor("pub-1").textContent).toContain("Unchanged since the last correction.");

    await act(async () => root.unmount());
  });

  it("edits content in place and saves it through onUpdateContent", async () => {
    const items = [publication({ id: "pub-1", type: "linkedin_text", status: "text_review", content: { text: "Hello world", lotKey: "lot-1" } })];
    const onUpdateContent = vi.fn().mockResolvedValue(items[0]);
    const { root } = await render(items, { onUpdateContent });

    const textarea = cardFor("pub-1").querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Updated body"));
    await flushReact();

    const saveButton = Array.from(cardFor("pub-1").querySelectorAll("button")).find((b) => b.textContent === "Save content");
    expect(saveButton).toBeTruthy();
    await act(async () => { saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(onUpdateContent).toHaveBeenCalledWith(items[0], expect.objectContaining({ text: "Updated body" }));

    await act(async () => root.unmount());
  });

  it("lets Antoine switch between lots and hints that lot-less content stays in the List tab", async () => {
    const items = [
      publication({ id: "pub-1", content: { text: "A", media: "https://cdn.example.com/a.png", lotKey: "lot-a" } }),
      publication({ id: "pub-2", content: { text: "B", media: "https://cdn.example.com/b.png", lotKey: "lot-b" } }),
      publication({ id: "pub-3", content: { text: "C", media: "https://cdn.example.com/c.png" } }),
    ];
    const { root } = await render(items);

    expect(container.querySelectorAll('[data-testid="lot-review-tab"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-testid="lot-review-card"]')).toHaveLength(1);
    expect(container.textContent).toContain("Content without a lot stays visible in the List tab.");

    const otherLotTab = Array.from(container.querySelectorAll('[data-testid="lot-review-tab"]')).find((b) => b.textContent?.includes("lot-b")) as HTMLButtonElement;
    await act(async () => { otherLotTab?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(cardFor("pub-2")).toBeTruthy();
    expect(cardFor("pub-1")).toBeFalsy();

    await act(async () => root.unmount());
  });

  it("shows an empty state when there is nothing to review", async () => {
    const { root } = await render([]);

    expect(container.textContent).toContain("No lot to review yet.");

    await act(async () => root.unmount());
  });
});
