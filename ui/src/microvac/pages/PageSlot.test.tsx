// @vitest-environment jsdom
import { Context } from "@deepseek-ai/cordis";
import { act, createElement, lazy, useState, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markKernelSettled, markKernelStarting } from "../kernel/readiness";
import { microvacUi } from "../ui-module";
import { PageCount, PageNavEntry, PageSlot } from "./PageSlot";
import { PageRegistry, setSwitchedOffPlugins } from "./registry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;
const fibers: { dispose(): Promise<unknown> }[] = [];

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
  act(() => root?.unmount());
  root = undefined;
  for (const fiber of fibers.splice(0)) await act(async () => void (await fiber.dispose()));
  setSwitchedOffPlugins([]);
  markKernelSettled();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function kernel() {
  const ctx = new Context();
  fibers.push(await ctx.plugin(PageRegistry));
  return ctx;
}

function render(node: React.ReactNode, queryClient = new QueryClient()) {
  act(() => {
    root = createRoot(container);
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(MemoryRouter, { initialEntries: ["/MVC/decisions?card=interaction:1"] }, node),
      ),
    );
  });
}

const Upstream = () => createElement("p", null, "upstream page");

describe("PageSlot", () => {
  it("shows the upstream page when no plugin occupies the slot", () => {
    render(createElement(PageSlot, { slot: "decisions", fallback: createElement(Upstream) }));
    expect(container.textContent).toBe("upstream page");
  });

  it("renders the plugin page inside the host tree: router, query cache and Microvac UI are the host's", async () => {
    const ctx = await kernel();
    const queryClient = new QueryClient();
    queryClient.setQueryData(["host", "greeting"], "hello from the host cache");
    function PluginPage() {
      const ui = microvacUi;
      const location = ui.useLocation();
      const [params] = ui.useSearchParams();
      const cached = ui.useQueryClient().getQueryData<string>(["host", "greeting"]);
      return createElement("p", null, `${location.pathname} ${params.get("card")} ${cached}`);
    }
    await act(async () => void ctx.pages.provide("decisions", { id: "native", component: PluginPage }));
    render(createElement(PageSlot, { slot: "decisions", fallback: createElement(Upstream) }), queryClient);
    expect(container.textContent).toBe("/MVC/decisions interaction:1 hello from the host cache");
  });

  it("returns to the upstream page when the plugin leaves, and to the previous occupant first", async () => {
    const ctx = await kernel();
    const first = await ctx.plugin({
      name: "classic",
      inject: ["pages"],
      apply: (inner: Context) => void inner.pages.provide("decisions", { id: "classic", component: () => createElement("p", null, "classic") }),
    });
    const second = await ctx.plugin({
      name: "native",
      inject: ["pages"],
      apply: (inner: Context) => void inner.pages.provide("decisions", { id: "native", component: () => createElement("p", null, "native") }),
    });
    render(createElement(PageSlot, { slot: "decisions", fallback: createElement(Upstream) }));
    expect(container.textContent).toBe("native");
    await act(async () => void (await second.dispose()));
    expect(container.textContent).toBe("classic");
    await act(async () => void (await first.dispose()));
    expect(container.textContent).toBe("upstream page");
  });

  it("falls back to the upstream page when the plugin page throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = await kernel();
    await act(async () =>
      void ctx.pages.provide("decisions", {
        id: "broken",
        component: () => {
          throw new Error("boom");
        },
      }),
    );
    render(createElement(PageSlot, { slot: "decisions", fallback: createElement(Upstream) }));
    expect(container.textContent).toBe("upstream page");
  });

  it("stays on the route while a lazy plugin page loads, even when the fallback is a redirect", async () => {
    let load!: (module: { default: ComponentType }) => void;
    const LazyPage = lazy(() => new Promise<{ default: ComponentType }>((resolve) => { load = resolve; }));
    const ctx = await kernel();
    await act(async () => void ctx.pages.provide("publications", { id: "publications", component: LazyPage }));
    const slot = createElement(PageSlot, { slot: "publications", fallback: createElement(Navigate, { to: "/elsewhere", replace: true }) });
    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(MemoryRouter, { initialEntries: ["/publications"] },
          createElement(Routes, null,
            createElement(Route, { path: "/publications", element: slot }),
            createElement(Route, { path: "/elsewhere", element: createElement("p", null, "redirected") }))),
      );
    });
    expect(container.textContent).toBe("");
    await act(async () => load({ default: () => createElement("p", null, "publications page") }));
    expect(container.textContent).toBe("publications page");
  });

  it("waits for the kernel instead of flashing the upstream page, then shows the plugin's", async () => {
    markKernelStarting(60_000);
    render(createElement(PageSlot, { slot: "decisions", fallback: createElement(Upstream) }));
    expect(container.textContent).toBe("");
    const ctx = await kernel();
    await act(async () => void ctx.pages.provide("decisions", { id: "native", component: () => createElement("p", null, "native") }));
    expect(container.textContent).toBe("native");
  });

  it("shows the upstream page once a kernel without a page plugin settles", () => {
    markKernelStarting(60_000);
    render(createElement(PageSlot, { slot: "blocked", fallback: createElement(Upstream) }));
    expect(container.textContent).toBe("");
    act(() => markKernelSettled());
    expect(container.textContent).toBe("upstream page");
  });
});

describe("PageCount", () => {
  const badge = (count: number) => createElement("span", null, String(count));

  it("shows the upstream count without an occupant or when the occupant gives none", async () => {
    render(createElement(PageCount, { slot: "decisions", fallback: 4, companyId: "c1", children: badge }));
    expect(container.textContent).toBe("4");
    const ctx = await kernel();
    await act(async () =>
      void ctx.pages.provide("decisions", { id: "classic", component: Upstream, useCount: () => undefined }),
    );
    expect(container.textContent).toBe("4");
  });

  it("shows the active page plugin's count, computed with a hook for the selected company", async () => {
    const ctx = await kernel();
    let setCount: (value: number) => void = () => {};
    const seen: (string | null)[] = [];
    await act(async () =>
      void ctx.pages.provide("decisions", {
        id: "native",
        component: Upstream,
        useCount: ({ companyId }) => {
          const [count, set] = useState(7);
          setCount = set;
          seen.push(companyId);
          return count;
        },
      }),
    );
    render(createElement(PageCount, { slot: "decisions", fallback: 4, companyId: "c1", children: badge }));
    expect(container.textContent).toBe("7");
    act(() => setCount(2));
    expect(container.textContent).toBe("2");
    expect(seen).toContain("c1");
  });

  it("refuses an occupant without a component", async () => {
    const ctx = await kernel();
    expect(() => ctx.pages.provide("decisions", { id: "x" } as never)).toThrow(/needs a component/);
  });
});

describe("PageNavEntry", () => {
  const Icon = () => null;
  const item = (entry: { label: string; to: string }, count: number) => createElement("a", { href: entry.to }, `${entry.label} ${count}`);

  it("shows nothing without an occupant, or when the occupant gives no navigation entry", async () => {
    render(createElement(PageNavEntry, { slot: "blocked", companyId: "c1", children: item }));
    expect(container.innerHTML).toBe("");
    const ctx = await kernel();
    await act(async () => void ctx.pages.provide("blocked", { id: "bare", component: Upstream, useCount: () => 3 }));
    expect(container.innerHTML).toBe("");
  });

  it("shows the occupant's navigation entry with the page's count, and leaves with the plugin", async () => {
    const ctx = await kernel();
    const fiber = await ctx.plugin({
      name: "blocked",
      inject: ["pages"],
      apply: (inner: Context) =>
        void inner.pages.provide("blocked", {
          id: "blocked",
          component: Upstream,
          useCount: () => 5,
          navigation: { label: "Blocked", icon: Icon, to: "/blocked" },
        }),
    });
    render(createElement(PageNavEntry, { slot: "blocked", companyId: "c1", children: item }));
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/blocked");
    expect(container.textContent).toBe("Blocked 5");
    await act(async () => void (await fiber.dispose()));
    expect(container.innerHTML).toBe("");
  });
});

describe("a plugin switched off for the selected company", () => {
  it("loses its page and its entry, and gets them back", async () => {
    const ctx = await kernel();
    ctx.pages.provide("sales", {
      id: "@microvac/plugin-sales",
      component: () => createElement("p", null, "sales page"),
      navigation: { label: "Sales", icon: () => null, to: "/sales" },
    });
    render(
      createElement("div", null,
        createElement(PageSlot, { slot: "sales", fallback: createElement(Upstream) }),
        createElement(PageNavEntry, { slot: "sales", companyId: "c1", children: (entry) => createElement("a", null, entry.label) }),
      ),
    );
    expect(container.textContent).toBe("sales pageSales");
    act(() => setSwitchedOffPlugins(["@microvac/plugin-sales"]));
    expect(container.textContent).toBe("upstream page");
    act(() => setSwitchedOffPlugins([]));
    expect(container.textContent).toBe("sales pageSales");
  });
});
