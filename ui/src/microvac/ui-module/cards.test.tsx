// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PluginCardInteraction } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("@/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client")>();
  return { ...actual, api: { ...actual.api, post: mocks.post } };
});
vi.mock("@/components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: string }) => <div data-markdown>{children}</div>,
}));

import { cards, type CardRendererProps } from "./cards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;
const disposers: (() => void)[] = [];

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function card(overrides: Partial<PluginCardInteraction> = {}, actions: string[] = ["approve"]): PluginCardInteraction {
  return {
    id: "card-1",
    companyId: "company-1",
    issueId: "issue-1",
    kind: "plugin_card",
    status: "pending",
    continuationPolicy: "wake_assignee",
    title: "Pick a plan",
    summary: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: { plugin: "openui-cards", type: "openui", body: "root = Card([])", actions },
    result: null,
    ...overrides,
  } as PluginCardInteraction;
}

function render(interaction: PluginCardInteraction) {
  const client = new QueryClient();
  root = createRoot(container);
  act(() => root!.render(
    <QueryClientProvider client={client}>
      <cards.PluginCard interaction={interaction} />
    </QueryClientProvider>,
  ));
}

function Approve({ card: view, answerable, answer }: CardRendererProps) {
  return (
    <button type="button" disabled={!answerable} onClick={() => void answer({ actionId: "approve", values: { budget: 300 } }).catch(() => {})}>
      {view.type}:{view.body}
    </button>
  );
}

describe("card body registry", () => {
  it("finds the exact type first, then the plugin's \"*\", and forgets a removed renderer", () => {
    const any = () => null;
    const exact = () => null;
    disposers.push(cards.register("openui-cards", "*", any));
    const dispose = cards.register("openui-cards", "openui", exact);
    expect(cards.lookup("openui-cards", "openui")).toBe(exact);
    expect(cards.lookup("openui-cards", "other")).toBe(any);
    expect(cards.lookup("someone-else", "openui")).toBeNull();
    dispose();
    expect(cards.lookup("openui-cards", "openui")).toBe(any);
  });

  it("says the plugin is disabled when no renderer is registered, and draws the body once it starts", () => {
    render(card());
    expect(container.textContent).toContain("Pick a plan");
    expect(container.textContent).toContain("Plugin openui-cards disabled");
    act(() => void disposers.push(cards.register("openui-cards", "openui", Approve)));
    expect(container.textContent).not.toContain("disabled");
    expect(container.querySelector("button")?.textContent).toBe("openui:root = Card([])");
  });

  it("sends the renderer's answer to /respond as a plugin card answer", async () => {
    disposers.push(cards.register("openui-cards", "openui", Approve));
    mocks.post.mockResolvedValueOnce(card({ status: "answered" }));
    render(card());
    await act(async () => container.querySelector("button")!.click());
    expect(mocks.post).toHaveBeenCalledWith("/issues/issue-1/interactions/card-1/respond", {
      pluginCard: { actionId: "approve", values: { budget: 300 } },
    });
  });

  it("shows the server's refusal", async () => {
    disposers.push(cards.register("openui-cards", "openui", Approve));
    mocks.post.mockRejectedValueOnce(new Error("budget must be at most 200"));
    render(card());
    await act(async () => container.querySelector("button")!.click());
    expect(container.querySelector("[role=alert]")?.textContent).toBe("budget must be at most 200");
  });

  it("offers Seen on a pending presentation card, even without its plugin", async () => {
    mocks.post.mockResolvedValueOnce(card({ status: "answered" }, []));
    render(card({ continuationPolicy: "none" }, []));
    const seen = [...container.querySelectorAll("button")].find((button) => button.textContent === "Seen");
    expect(seen).toBeDefined();
    await act(async () => seen!.click());
    expect(mocks.post).toHaveBeenCalledWith("/issues/issue-1/interactions/card-1/respond", {
      pluginCard: { actionId: null, values: {} },
    });
  });

  it("shows the answer's summary once answered, without Seen", () => {
    render(card({
      status: "answered",
      result: { version: 1, actionId: "approve", values: {}, note: null, summaryMarkdown: "Approve · budget = 300" },
    }, []));
    expect(container.textContent).toContain("Approve · budget = 300");
    expect(container.textContent).not.toContain("Seen");
  });
});
