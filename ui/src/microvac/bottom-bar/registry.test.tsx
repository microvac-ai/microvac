// @vitest-environment jsdom
import { Context } from "@deepseek-ai/cordis";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { i18n } from "@/i18n";
import { PageRegistry } from "../pages/registry";
import { arrangeBottomBar, BottomBarRegistry, parseBottomBarLayout } from "./registry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { issuePrefix: "PAP" } }),
}));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("@/hooks/useAgentChatEnabled", () => ({ useAgentChatEnabled: () => ({ enabled: true }) }));
vi.mock("@/hooks/useCoordinatorWorkspaceEnabled", () => ({ useCoordinatorWorkspaceEnabled: () => ({ enabled: false }) }));
vi.mock("@/hooks/useCombinedInboxTasksEnabled", () => ({ useCombinedInboxTasksEnabled: () => ({ enabled: false }) }));
vi.mock("@/hooks/useCompanyHomePath", () => ({ useCompanyHomePath: () => ({ path: "/dashboard" }) }));
vi.mock("@/hooks/useResponsibilitiesEnabled", () => ({ useResponsibilitiesEnabled: () => ({ enabled: false }) }));
vi.mock("@/hooks/useInboxBadge", () => ({ useInboxBadge: () => ({ inbox: 3 }) }));
vi.mock("@/hooks/useCoordinatorAttentionCount", () => ({ useCoordinatorAttentionCount: () => 5 }));

let root: Root | undefined;
let container: HTMLElement;
let ctx: Context;
let fibers: { dispose(): unknown }[] = [];

beforeEach(async () => {
  container = document.body.appendChild(document.createElement("div"));
  ctx = new Context();
  fibers = [await ctx.plugin(PageRegistry), await ctx.plugin(BottomBarRegistry)];
});

afterEach(async () => {
  act(() => root?.unmount());
  root = undefined;
  for (const fiber of fibers.reverse()) await act(async () => void (await fiber.dispose()));
  document.body.innerHTML = "";
});

function render() {
  act(() => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={["/PAP/issues"]}>
        <MobileBottomNav visible />
      </MemoryRouter>,
    );
  });
}

const labels = () => [...container.querySelectorAll("a, button")].map((node) => node.textContent);

/** A synced config reference, as `dsh-client-modules` gives the bottom-bar plugin. */
function syncedRef(value: string | undefined) {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    set(next: string | undefined) {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

function plugin(apply: (inner: Context) => void, inject: string[] = ["bottomBar"]) {
  return ctx.plugin({ name: `p${Math.random()}`, inject, apply });
}

describe("bottom bar layout", () => {
  it("parses the settings text and skips unknown ids", () => {
    expect(parseBottomBarLayout(" home,chat  decisions,home ")).toEqual(["home", "chat", "decisions"]);
    expect(parseBottomBarLayout("")).toBeUndefined();
    expect(parseBottomBarLayout(undefined)).toBeUndefined();
    const catalog = new Map([["home", 1], ["inbox", 2]]);
    expect(arrangeBottomBar(["inbox", "nope", "home"], catalog, [9])).toEqual([2, 1]);
    expect(arrangeBottomBar(["nope"], catalog, [9])).toEqual([9]);
  });

  it("shows the upstream bar without a layout", () => {
    render();
    expect(labels()).toEqual(["Home", "Chat", "New Task", "Tasks", "Agents", "3Inbox"]);
  });

  it("shows the instance default from the bottom-bar plugin: Decisions replaces Agents, with the decisions count", async () => {
    const entries = syncedRef("home, chat, new-task, tasks, decisions, inbox");
    await act(async () => void fibers.push(await plugin((inner) => void inner.bottomBar.arrange(entries))));
    render();
    expect(labels()).toEqual(["Home", "Chat", "New Task", "Tasks", "5Decisions", "3Inbox"]);
    expect(container.querySelector('a[href="/PAP/decisions"]')).not.toBeNull();
  });

  it("follows the synced setting as it changes, and returns to the upstream bar when the plugin stops", async () => {
    const entries = syncedRef("home, decisions");
    const fiber = await plugin((inner) => void inner.bottomBar.arrange(entries));
    render();
    expect(labels()).toEqual(["Home", "5Decisions"]);
    act(() => entries.set("inbox, home"));
    expect(labels()).toEqual(["3Inbox", "Home"]);
    act(() => entries.set(undefined));
    expect(labels()).toEqual(["Home", "Chat", "New Task", "Tasks", "Agents", "3Inbox"]);
    act(() => entries.set("decisions"));
    await act(async () => void (await fiber.dispose()));
    expect(labels()).toEqual(["Home", "Chat", "New Task", "Tasks", "Agents", "3Inbox"]);
  });

  it("lists entries page plugins add, with their badge, and drops them when the plugin leaves", async () => {
    const Icon = () => <svg />;
    await act(async () => void fibers.push(await plugin((inner) => void inner.bottomBar.arrange(syncedRef("home, goals")))));
    const page = await plugin((inner) => {
      inner.bottomBar.provide({ id: "goals", label: "Goals", icon: Icon, to: "/goals", useBadge: ({ companyId }) => (companyId === "company-1" ? 2 : 0) });
    });
    render();
    expect(labels()).toEqual(["Home", "2Goals"]);
    expect(container.querySelector('a[href="/PAP/goals"]')).not.toBeNull();
    await act(async () => void (await page.dispose()));
    expect(labels()).toEqual(["Home"]);
  });

  it("shows a label function in the current UI language", async () => {
    const Icon = () => <svg />;
    await act(async () => void fibers.push(await plugin((inner) => void inner.bottomBar.arrange(syncedRef("goals")))));
    await act(async () =>
      void fibers.push(
        await plugin((inner) => {
          inner.bottomBar.provide({ id: "goals", label: () => (i18n.language === "fr" ? "Objectifs" : "Goals"), icon: Icon, to: "/goals" });
        }),
      ),
    );
    render();
    expect(labels()).toEqual(["Goals"]);
    await act(async () => void (await i18n.changeLanguage("fr")));
    expect(labels()).toEqual(["Objectifs"]);
    await act(async () => void (await i18n.changeLanguage("en")));
  });

  it("takes the decisions badge from the active decisions page plugin", async () => {
    await act(async () => void fibers.push(await plugin((inner) => void inner.bottomBar.arrange(syncedRef("decisions")))));
    await act(async () =>
      void fibers.push(
        await plugin((inner) => void inner.pages.provide("decisions", { id: "native", component: () => null, useCount: () => 8 }), ["pages"]),
      ),
    );
    render();
    expect(labels()).toEqual(["8Decisions"]);
  });

  it("refuses malformed contributions", () => {
    expect(() => ctx.bottomBar.provide({ id: "" } as never)).toThrow(/needs an id/);
    expect(() => ctx.bottomBar.provide({ id: "x", label: "X", to: "/x" } as never)).toThrow(/label, an icon and a path/);
    expect(() => ctx.bottomBar.arrange({} as never)).toThrow(/get\(\)/);
  });
});
