// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SidebarOrderSettings } from "./SidebarOrderSettings";

vi.mock("@/hooks/useCoordinatorWorkspaceEnabled", () => ({
  useCoordinatorWorkspaceEnabled: () => ({ enabled: true, loaded: true, userId: "user-settings-1" }),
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
