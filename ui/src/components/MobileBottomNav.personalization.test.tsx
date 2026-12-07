// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileBottomNav } from "./MobileBottomNav";

vi.mock("../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { issuePrefix: "PAP" } }),
}));

vi.mock("../context/DialogContext", () => ({
  useDialogActions: () => ({ openNewIssue: vi.fn() }),
}));

vi.mock("@/hooks/useAgentChatEnabled", () => ({
  useAgentChatEnabled: () => ({ enabled: false }),
}));

vi.mock("@/hooks/useCoordinatorWorkspaceEnabled", () => ({
  useCoordinatorWorkspaceEnabled: () => ({ enabled: true, userId: "user-personal-bar-1" }),
}));

vi.mock("@/hooks/useCombinedInboxTasksEnabled", () => ({
  useCombinedInboxTasksEnabled: () => ({ enabled: false }),
}));

vi.mock("@/hooks/useCompanyHomePath", () => ({
  useCompanyHomePath: () => ({ path: "/dashboard" }),
}));

vi.mock("@/hooks/useResponsibilitiesEnabled", () => ({
  useResponsibilitiesEnabled: () => ({ enabled: false }),
}));

vi.mock("../hooks/useInboxBadge", () => ({
  useInboxBadge: () => ({ inbox: 0 }),
}));

vi.mock("@/hooks/useCoordinatorAttentionCount", () => ({
  useCoordinatorAttentionCount: () => 0,
}));

describe("MobileBottomNav personal order/hidden preference (MON-1202)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    root = null;
    container.remove();
    localStorage.clear();
  });

  it("hides an entry a person chose to hide, and keeps the rest reachable", () => {
    localStorage.setItem(
      "paperclip.coordinator.hidden-bottom-bar.v1:user-personal-bar-1",
      JSON.stringify(["tasks"]),
    );
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        <MemoryRouter initialEntries={["/PAP/issues"]}>
          <MobileBottomNav visible />
        </MemoryRouter>,
      );
    });
    const links = Array.from(container.querySelectorAll("a"));
    expect(links.some(link => link.getAttribute("href") === "/PAP/issues")).toBe(false);
    expect(links.some(link => link.getAttribute("href") === "/PAP/decisions")).toBe(true);
  });

  it("reorders entries per the stored sequence", () => {
    localStorage.setItem(
      "paperclip.coordinator.bottom-bar-order.v1:user-personal-bar-1",
      JSON.stringify(["decisions", "chat", "home", "tasks", "new-task"]),
    );
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        <MemoryRouter initialEntries={["/PAP/issues"]}>
          <MobileBottomNav visible />
        </MemoryRouter>,
      );
    });
    const grid = container.querySelector(".grid.h-16");
    const hrefs = Array.from(grid?.querySelectorAll("a") ?? []).map(a => a.getAttribute("href"));
    // "home" is absent from the catalog here (Responsibilities-home is off), so
    // it is skipped; "new-task" is an action button, not a link.
    expect(hrefs).toEqual(["/PAP/decisions", "/PAP/chats", "/PAP/issues"]);
  });

  it("falls back to the full bar if hiding every entry would leave it empty", () => {
    localStorage.setItem(
      "paperclip.coordinator.hidden-bottom-bar.v1:user-personal-bar-1",
      JSON.stringify(["home", "chat", "new-task", "tasks", "agents", "inbox", "decisions"]),
    );
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        <MemoryRouter initialEntries={["/PAP/issues"]}>
          <MobileBottomNav visible />
        </MemoryRouter>,
      );
    });
    const links = Array.from(container.querySelectorAll("a"));
    expect(links.length).toBeGreaterThan(0);
  });
});
