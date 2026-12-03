// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarNavItem } from "./SidebarNavItem";

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: null, selectedCompany: null }),
}));

vi.mock("../context/SidebarContext", () => ({
  useSidebar: () => ({ isMobile: false, setSidebarOpen: () => {} }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

function render(node: React.ReactNode) {
  act(() => {
    root = createRoot(container);
    root.render(createElement(MemoryRouter, null, node));
  });
}

describe("SidebarNavItem badge tone", () => {
  // MON-1147: the blocked-tasks count must read as an alert (red), not the
  // default primary tone used for ordinary counts like unread chats.
  it("renders a red badge when badgeTone is danger", () => {
    render(
      createElement(SidebarNavItem, {
        to: "/blocked",
        label: "Blocked",
        badge: 3,
        badgeLabel: "blocked",
        badgeTone: "danger",
      }),
    );
    const badge = container.querySelector("[aria-label='3 blocked']");
    expect(badge).not.toBeNull();
    expect(badge?.className).toContain("bg-red-600/90");
  });

  it("renders the default (non-red) tone when no badgeTone is given", () => {
    render(
      createElement(SidebarNavItem, {
        to: "/chats",
        label: "Chat",
        badge: 2,
        badgeLabel: "unread chats",
      }),
    );
    const badge = container.querySelector("[aria-label='2 unread chats']");
    expect(badge).not.toBeNull();
    expect(badge?.className).not.toContain("bg-red-600/90");
  });
});
