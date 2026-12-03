import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const uiRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

function loadWorker(windows: { url: string; focus: () => Promise<void>; navigate: (url: string) => Promise<void> }[] = []) {
  const listeners = new Map<string, (event: unknown) => void>();
  const swSelf = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    location: { origin: "https://board.example.com" },
    registration: { showNotification: vi.fn(async () => {}) },
    clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => null) },
  };
  new Function("self", "URL", readFileSync(resolve(uiRoot, "public/microvac-push-sw.js"), "utf8"))(swSelf, URL);
  const dispatch = async (type: string, event: object) => {
    const pending: Promise<unknown>[] = [];
    listeners.get(type)!({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
    await Promise.all(pending);
  };
  return { swSelf, dispatch };
}

describe("microvac push service worker", () => {
  it("shows the notification the server sent", async () => {
    const { swSelf, dispatch } = loadWorker();
    const payload = { title: "MV-1: Awaiting your answer", body: "Pick a database", url: "/MV/issues/MV-1", tag: "microvac-issue-1" };
    await dispatch("push", { data: { json: () => payload, text: () => JSON.stringify(payload) } });
    expect(swSelf.registration.showNotification).toHaveBeenCalledWith(
      "MV-1: Awaiting your answer",
      expect.objectContaining({ body: "Pick a database", tag: "microvac-issue-1", data: { url: "/MV/issues/MV-1" } }),
    );
  });

  it("never opens an off-site URL", async () => {
    const { swSelf, dispatch } = loadWorker();
    await dispatch("push", { data: { json: () => ({ title: "x", url: "https://evil.example.com" }), text: () => "" } });
    expect(swSelf.registration.showNotification).toHaveBeenCalledWith("x", expect.objectContaining({ data: { url: "/" } }));
  });

  it("focuses an open board tab on the issue, or opens one", async () => {
    const tab = { url: "https://board.example.com/MV/dashboard", focus: vi.fn(async () => {}), navigate: vi.fn(async () => {}) };
    const withTab = loadWorker([tab]);
    const notification = { close: vi.fn(), data: { url: "/MV/issues/MV-1" } };
    await withTab.dispatch("notificationclick", { notification });
    expect(notification.close).toHaveBeenCalled();
    expect(tab.navigate).toHaveBeenCalledWith("https://board.example.com/MV/issues/MV-1");

    const noTab = loadWorker();
    await noTab.dispatch("notificationclick", { notification });
    expect(noTab.swSelf.clients.openWindow).toHaveBeenCalledWith("https://board.example.com/MV/issues/MV-1");
  });

  it("keeps the card a question's notification points at", async () => {
    const tab = { url: "https://board.example.com/MV/dashboard", focus: vi.fn(async () => {}), navigate: vi.fn(async (_url: string) => {}) };
    const worker = loadWorker([tab]);
    const url = "/MV/decisions?card=issue_thread_interaction%3Ai-7";
    await worker.dispatch("notificationclick", { notification: { close: vi.fn(), data: { url } } });
    const opened = new URL(tab.navigate.mock.calls[0]![0]);
    expect(opened.pathname).toBe("/MV/decisions");
    expect(opened.searchParams.get("card")).toBe("issue_thread_interaction:i-7");
  });
});
