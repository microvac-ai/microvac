// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicationsLotReview } from "./PublicationsLotReview";
import type { Publication, PublicationItemResult, PublicationVerdict } from "@/api/publications";

const listVerdictsMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/publications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/publications")>();
  return {
    ...actual,
    publicationsApi: {
      ...actual.publicationsApi,
      listVerdicts: (...args: unknown[]) => listVerdictsMock(...args),
    },
  };
});

function publication(overrides: Partial<Publication>): Publication {
  return {
    id: "pub-1",
    companyId: "company-1",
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
    companyId: "company-1",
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
    container = document.createElement("div");
    document.body.appendChild(container);
    window.localStorage.clear();
    listVerdictsMock.mockResolvedValue([]);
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

  async function render(
    publications: Publication[],
    overrides: Partial<{
      onSubmitDecisions: (decisions: unknown) => Promise<{ results: PublicationItemResult<Publication>[] }>;
      onUpdateContent: (item: Publication, content: Record<string, unknown>) => Promise<Publication>;
      client: QueryClient;
    }> = {},
  ) {
    const client = overrides.client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onSubmitDecisions = overrides.onSubmitDecisions ?? vi.fn().mockResolvedValue({ results: [] });
    const onUpdateContent = overrides.onUpdateContent ?? vi.fn().mockResolvedValue(publications[0]);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <PublicationsLotReview
            companyId="company-1"
            publications={publications}
            busy={false}
            onSubmitDecisions={onSubmitDecisions as never}
            onUpdateContent={onUpdateContent}
          />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();
    return { root, onSubmitDecisions, onUpdateContent, client };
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
    expect(cardFor("pub-1").querySelector("img")?.getAttribute("src")).toBe("https://cdn.example.com/a.png");
    expect(cardFor("pub-2").querySelector("video")?.getAttribute("src")).toBe("https://cdn.example.com/b.mp4");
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

    const sendButton = findButton("Send my verdict");
    expect(sendButton?.hasAttribute("disabled")).toBe(true);

    const textarea = card.querySelector(`#lot-comment-pub-1`) as HTMLTextAreaElement;
    await act(async () => setTextareaValue(textarea, "Fix the headline"));
    await flushReact();

    expect(findButton("Send my verdict")?.hasAttribute("disabled")).toBe(false);

    await act(async () => root.unmount());
  });

  it("shows the approve-all button only until a decision is made, then the two partial-send buttons", async () => {
    const items = [publication({ id: "pub-1" }), publication({ id: "pub-2" })];
    const { root } = await render(items);

    expect(findButton("All good, approve all 2")).toBeTruthy();

    const approveButton = Array.from(cardFor("pub-1").querySelectorAll("button")).find((b) => b.textContent === "Approve");
    await act(async () => { approveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();

    expect(findButton("All good, approve all 2")).toBeFalsy();
    expect(findButton("Send only this verdict")).toBeTruthy();
    expect(findButton("Approve the last one and send")).toBeTruthy();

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

    const approveAll = findButton("All good, approve all 2");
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

    const sendOnly = findButton("Send only this verdict");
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

    const approveAll = findButton("All good, approve all 2");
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
    listVerdictsMock.mockImplementation((_companyId: string, id: string) => {
      if (id !== "pub-1") return Promise.resolve([]);
      return Promise.resolve([
        verdict({ comment: "Please redo the photo", contentSnapshot: { media: "https://cdn.example.com/old.png" } }),
      ]);
    });
    const items = [publication({ id: "pub-1", content: { text: "Hello", media: "https://cdn.example.com/old.png", lotKey: "lot-1" } })];
    const { root } = await render(items);

    expect(cardFor("pub-1").textContent).toContain("Previous comment");
    expect(cardFor("pub-1").textContent).toContain("Please redo the photo");
    expect(cardFor("pub-1").textContent).toContain("Unchanged since the last correction.");

    await act(async () => root.unmount());
  });

  async function click(element: Element | undefined | null) {
    expect(element).toBeTruthy();
    await act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flushReact();
  }

  function cardButton(id: string, text: string): HTMLButtonElement | undefined {
    return Array.from(cardFor(id).querySelectorAll("button")).find((button) => button.textContent === text);
  }

  const textPost = (overrides: Partial<Publication> = {}) =>
    publication({ type: "linkedin_text", status: "text_review", content: { text: "Hello world", lotKey: "lot-1" }, ...overrides });

  it("shows the text to read, and no form field before a verdict", async () => {
    const { root } = await render([textPost()]);

    expect(cardFor("pub-1").textContent).toContain("Hello world");
    expect(cardFor("pub-1").querySelector("textarea, input")).toBeNull();

    await act(async () => root.unmount());
  });

  it("retouches the judged stage only, then counts the item as approved without sending it", async () => {
    const items = [textPost()];
    const onUpdateContent = vi.fn().mockResolvedValue(items[0]);
    const { root, onSubmitDecisions } = await render(items, { onUpdateContent });

    await click(cardButton("pub-1", "Correct"));
    await click(cardButton("pub-1", "Edit it myself"));
    expect(findButton("Send my verdict")?.hasAttribute("disabled")).toBe(true);
    await act(async () => setTextareaValue(cardFor("pub-1").querySelector("textarea")!, "Updated body"));
    await click(cardButton("pub-1", "Keep my version"));

    expect(onUpdateContent).toHaveBeenCalledWith(items[0], { text: "Updated body" });
    expect(cardButton("pub-1", "Approve")?.getAttribute("aria-pressed")).toBe("true");
    expect(onSubmitDecisions).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it("keeps the edited text on screen when the save fails", async () => {
    const onUpdateContent = vi.fn().mockRejectedValue(new Error("Version conflict"));
    const { root } = await render([textPost()], { onUpdateContent });

    await click(cardButton("pub-1", "Correct"));
    await click(cardButton("pub-1", "Edit it myself"));
    await act(async () => setTextareaValue(cardFor("pub-1").querySelector("textarea")!, "Updated body"));
    await click(cardButton("pub-1", "Keep my version"));

    expect(cardFor("pub-1").textContent).toContain("Version conflict");
    expect(cardFor("pub-1").querySelector("textarea")?.value).toBe("Updated body");
    expect(cardButton("pub-1", "Approve")).toBeUndefined();

    await act(async () => root.unmount());
  });

  it("orders the columns by their place in the lot and names a weekly lot by its week", async () => {
    const content = (postId: string) => ({ text: postId, postId, lotKey: "L-2026-W50" });
    const { root } = await render([
      textPost({ id: "pub-10", content: content("P10") }),
      textPost({ id: "pub-2", content: content("P02") }),
    ]);

    const ids = Array.from(container.querySelectorAll('[data-testid="lot-review-card"]')).map((card) => card.getAttribute("data-publication-id"));
    expect(ids).toEqual(["pub-2", "pub-10"]);
    expect(cardFor("pub-2").textContent).toContain("1 of 2");
    expect(container.querySelector('[data-testid="lot-review-tab"]')?.textContent).toBe("Week 50 (2)");

    await act(async () => root.unmount());
  });

  it("sums up the verdicts, names the column that lacks a comment, then confirms what was sent", async () => {
    const items = [textPost({ id: "pub-1" }), textPost({ id: "pub-2" }), textPost({ id: "pub-3" })];
    const onSubmitDecisions = vi.fn().mockResolvedValue({
      results: [
        { id: "pub-1", ok: true, publication: items[0] },
        { id: "pub-2", ok: true, publication: items[1] },
      ],
    });
    const { root } = await render(items, { onSubmitDecisions });
    const status = () => container.querySelector('[data-testid="lot-review-status"]')?.textContent;

    await click(cardButton("pub-1", "Approve"));
    await click(cardButton("pub-2", "Correct"));
    expect(status()).toBe("Write your comment on number 2 to send.");

    await act(async () => setTextareaValue(cardFor("pub-2").querySelector("textarea")!, "Shorter"));
    expect(status()).toBe("1 approved, 1 to correct, 1 without a verdict.");

    await click(findButton("Send only these 2 verdicts"));
    expect(container.querySelector('[data-testid="lot-review-sent"]')?.textContent).toBe("Sent: 1 approved, 1 to correct.");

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
