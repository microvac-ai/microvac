// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SidebarOrderSettings } from "./SidebarOrderSettings";

const workspace = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useCoordinatorWorkspaceEnabled", () => ({
  useCoordinatorWorkspaceEnabled: () => ({ enabled: workspace.enabled, loaded: true, userId: "user-settings-1" }),
}));
vi.mock("@/hooks/useResponsibilitiesEnabled", () => ({
  useResponsibilitiesEnabled: () => ({ enabled: false, loaded: true, error: null, retry: () => {} }),
}));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: null, selectedCompany: null }),
}));
vi.mock("@/context/SidebarContext", () => ({
  useSidebar: () => ({ isMobile: false, setSidebarOpen: () => {} }),
}));

afterEach(() => {
  localStorage.clear();
  workspace.enabled = true;
});

it("exposes classic menu settings and plugin entries", async () => {
  workspace.enabled = false;
  const { host, unmount } = await mount();
  expect(host.textContent).toContain("Left menu order");
  expect(host.querySelector("button[aria-label='Hide Blocked']")).toBeTruthy();
  expect(host.querySelector("button[aria-label='Hide Sales']")).toBeTruthy();
  expect(host.querySelector("button[aria-label='Hide Decisions']")).toBeTruthy();
  await unmount();
});

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><SidebarOrderSettings /></MemoryRouter>));
  return {
    host,
    async unmount() { await act(async () => root.unmount()); host.remove(); },
  };
}

it("lists the main rows, excluding Dashboard while Responsibilities is off", async () => {
  const { host, unmount } = await mount();
  const sections = Array.from(host.querySelectorAll("p.text-xs"));
  const mainRowsLabel = sections.find(el => el.textContent === "Main rows");
  expect(mainRowsLabel).toBeTruthy();
  const mainRowsList = mainRowsLabel!.nextElementSibling;
  const text = mainRowsList?.textContent ?? "";
  expect(text).toContain("Chat");
  expect(text).toContain("Tasks");
  expect(text).toContain("Inbox");
  expect(text).toContain("Blocked");
  expect(text).not.toContain("Dashboard");
  await unmount();
});

it("lists every available page with a pin control", async () => {
  const { host, unmount } = await mount();
  const buttons = Array.from(host.querySelectorAll("button[aria-label^='Pin ']"));
  expect(buttons.length).toBe(10); // moreDestinations has 10 entries, none pinned yet
  await unmount();
});

it("pinning a page from the list surfaces it in the pinned, ordered section", async () => {
  const { host, unmount } = await mount();
  const pinButton = Array.from(host.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Pin Routines");
  expect(pinButton).toBeTruthy();
  await act(async () => pinButton!.click());
  const unpinButton = host.querySelector("button[aria-label='Unpin Routines']");
  expect(unpinButton).toBeTruthy();
  await unmount();
});

it("hiding a main row moves it to the hidden list with a Show control", async () => {
  const { host, unmount } = await mount();
  const hideButton = Array.from(host.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Hide Chat");
  expect(hideButton).toBeTruthy();
  await act(async () => hideButton!.click());
  expect(host.querySelector("button[aria-label='Hide Chat']")).toBeNull();
  expect(host.querySelector("button[aria-label='Show Chat']")).toBeTruthy();
  await unmount();
});

it("showing a hidden page from the available pages list stops hiding it", async () => {
  const { host, unmount } = await mount();
  const hideButton = Array.from(host.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Hide Routines");
  expect(hideButton).toBeTruthy();
  await act(async () => hideButton!.click());
  expect(host.querySelector("button[aria-label='Hide Routines']")).toBeNull();
  const showButton = host.querySelector("button[aria-label='Show Routines']");
  expect(showButton).toBeTruthy();
  await act(async () => (showButton as HTMLButtonElement).click());
  expect(host.querySelector("button[aria-label='Hide Routines']")).toBeTruthy();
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
  expect(localStorage.getItem("paperclip.coordinator.hidden-nav.v1:user-settings-1")).toBeNull();
  expect(localStorage.getItem("paperclip.coordinator.primary-nav-order.v1:user-settings-1")).toBeNull();
  await unmount();
});
