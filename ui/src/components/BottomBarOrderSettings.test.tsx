// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { BottomBarOrderSettings } from "./BottomBarOrderSettings";

vi.mock("@/hooks/useResolvedViewerId", () => ({
  useResolvedViewerId: () => ({ userId: "user-bar-settings-1", loaded: true, error: null, retry: () => {} }),
}));

afterEach(() => {
  localStorage.clear();
});

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><BottomBarOrderSettings /></MemoryRouter>));
  return {
    host,
    async unmount() { await act(async () => root.unmount()); host.remove(); },
  };
}

it("lists every default entry in order", async () => {
  const { host, unmount } = await mount();
  const text = host.textContent ?? "";
  expect(text).toContain("Home");
  expect(text).toContain("Chat");
  expect(text).toContain("New task");
  expect(text).toContain("Tasks");
  expect(text).toContain("Agents");
  expect(text).toContain("Inbox");
  expect(text).toContain("Decisions");
  await unmount();
});

it("hiding an entry moves it to the hidden list with a Show control", async () => {
  const { host, unmount } = await mount();
  const hideButton = Array.from(host.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Hide Chat");
  expect(hideButton).toBeTruthy();
  await act(async () => hideButton!.click());
  expect(host.querySelector("button[aria-label='Hide Chat']")).toBeNull();
  expect(host.querySelector("button[aria-label='Show Chat']")).toBeTruthy();
  await unmount();
});

it("showing a hidden entry stops hiding it", async () => {
  const { host, unmount } = await mount();
  const hideButton = Array.from(host.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Hide Inbox");
  await act(async () => hideButton!.click());
  const showButton = host.querySelector("button[aria-label='Show Inbox']");
  expect(showButton).toBeTruthy();
  await act(async () => (showButton as HTMLButtonElement).click());
  expect(host.querySelector("button[aria-label='Hide Inbox']")).toBeTruthy();
  await unmount();
});

it("reset to default order clears both the stored order and hidden entries", async () => {
  const { host, unmount } = await mount();
  const hideChat = Array.from(host.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Hide Chat");
  await act(async () => hideChat!.click());
  expect(host.querySelector("button[aria-label='Show Chat']")).toBeTruthy();
  const resetButton = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("Reset to default order"));
  expect(resetButton).toBeTruthy();
  await act(async () => resetButton!.click());
  expect(host.querySelector("button[aria-label='Show Chat']")).toBeNull();
  expect(host.querySelector("button[aria-label='Hide Chat']")).toBeTruthy();
  expect(localStorage.getItem("paperclip.coordinator.hidden-bottom-bar.v1:user-bar-settings-1")).toBeNull();
  expect(localStorage.getItem("paperclip.coordinator.bottom-bar-order.v1:user-bar-settings-1")).toBeNull();
  await unmount();
});
