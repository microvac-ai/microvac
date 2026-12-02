// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserPush } from "./browser";
import { PushNotificationsCard } from "./PushNotificationsCard";

const mocks = vi.hoisted(() => ({ status: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), test: vi.fn() }));
vi.mock("./api", () => ({ microvacPushApi: mocks }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const subscription = { endpoint: "https://push.example.net/a", keys: { p256dh: "p", auth: "a" } };
let root: Root | undefined;
let container: HTMLElement;

function fakeBrowser(overrides: Partial<BrowserPush> = {}): BrowserPush {
  let current: PushSubscription | null = null;
  return {
    supported: () => true,
    permission: () => "default",
    current: async () => current,
    subscribe: vi.fn(async () => {
      current = { endpoint: subscription.endpoint, unsubscribe: vi.fn(async () => true) } as unknown as PushSubscription;
      return subscription;
    }),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

async function render(browser: BrowserPush) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(PushNotificationsCard, { browser }))));
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

const button = (label: string) => [...container.querySelectorAll("button")].find((node) => node.textContent === label);

describe("PushNotificationsCard", () => {
  it("subscribes this browser with the instance key", async () => {
    mocks.status
      .mockResolvedValueOnce({ enabled: true, publicKey: "KEY", reasons: ["awaiting_human_answer"], subscribed: false })
      .mockResolvedValue({ enabled: true, publicKey: "KEY", reasons: ["awaiting_human_answer"], subscribed: true });
    mocks.subscribe.mockResolvedValue({ subscribed: true });
    const browser = fakeBrowser();
    await render(browser);
    await vi.waitFor(() => expect(container.textContent).toContain("notified when an agent asks you a question"));
    act(() => button("Turn on")!.click());
    await vi.waitFor(() => expect(button("Turn off")).toBeDefined());
    expect(browser.subscribe).toHaveBeenCalledWith("KEY");
    expect(mocks.subscribe).toHaveBeenCalledWith(subscription);
    expect(mocks.status).toHaveBeenLastCalledWith(subscription.endpoint);
  });

  it("is hidden when the instance has push off", async () => {
    mocks.status.mockResolvedValue({ enabled: false, publicKey: null, reasons: [], subscribed: false });
    await render(fakeBrowser());
    await vi.waitFor(() => expect(mocks.status).toHaveBeenCalled());
    await act(async () => {});
    expect(container.textContent).toBe("");
  });

  it("explains when the browser cannot receive push", async () => {
    await render(fakeBrowser({ supported: () => false }));
    expect(container.textContent).toContain("cannot receive push notifications");
    expect(mocks.status).not.toHaveBeenCalled();
  });

  it("shows why subscribing failed", async () => {
    mocks.status.mockResolvedValue({ enabled: true, publicKey: "KEY", reasons: [], subscribed: false });
    await render(fakeBrowser({ subscribe: vi.fn(async () => { throw new Error("Notifications are blocked for this site in the browser settings."); }) }));
    await vi.waitFor(() => expect(button("Turn on")).toBeDefined());
    act(() => button("Turn on")!.click());
    await vi.waitFor(() => expect(container.querySelector("[role=alert]")).not.toBeNull());
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
});
