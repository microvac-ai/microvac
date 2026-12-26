// @vitest-environment jsdom
import { Context } from "@deepseek-ai/cordis";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ClassicNavGroup, ClassicNavigationSettings, ClassicSidebarNavigation } from "./ClassicNavigation";
import { SidebarProvider } from "@/context/SidebarContext";
import { PageNavEntry } from "@/microvac/pages/PageSlot";
import { PageRegistry } from "@/microvac/pages/registry";

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompany: { issuePrefix: "c1" } }) }));
// MON-1828: proves the Projects nav row also mounts starred projects, so a
// future refactor that re-hides it behind the wrong flag fails loudly here
// instead of only being visible by clicking around production.
vi.mock("@/components/SidebarStarredProjects", () => ({
  SidebarStarredProjects: () => <div data-testid="starred-projects-marker" />,
}));

const entries = {
  tasks: <a href="/issues">Tasks link</a>,
  blocked: <a href="/blocked">Blocked link</a>,
  sales: <a href="/sales">Sales link</a>,
  decisions: <a href="/decisions">Decisions link</a>,
};

afterEach(() => localStorage.clear());

const customize = (host: HTMLElement) => act(async () => host.querySelector<HTMLButtonElement>("nav button[aria-pressed]")!.click());

it("shows hide and reorder controls only while menu customization is toggled on", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><nav><ClassicNavGroup userId="alice" entries={entries} /></nav></MemoryRouter>));
  const labels = () => [...host.querySelectorAll("nav button")].map(b => b.getAttribute("aria-label") ?? b.textContent);
  expect(labels()).toEqual(["Customize menu"]);
  await customize(host);
  expect(host.querySelector("nav button[aria-pressed]")!.getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector("nav button[aria-label='Hide Sales']")).not.toBeNull();
  expect(host.querySelector("nav button[aria-label='Reorder pinned Sales']")).not.toBeNull();
  await customize(host);
  expect(labels()).toEqual(["Customize menu"]);
  await act(async () => root.unmount());
  host.remove();
});

it("does not render controls for an unavailable page plugin", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ClassicNavGroup userId="alice" entries={{ sales: <PageNavEntry slot="sales" companyId={null}>{entry => <a href={entry.to}>{entry.label}</a>}</PageNavEntry> }} />));
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-pressed]")!.click());
  expect([...host.querySelectorAll("button")].map(b => b.textContent)).toEqual(["Done"]);
  await act(async () => root.unmount());
  host.remove();
});

it("tracks active page-plugin entries and persists their visibility and order", async () => {
  const ctx = new Context();
  const registry = await ctx.plugin(PageRegistry);
  const Icon = () => null;
  const Page = () => null;
  localStorage.setItem("paperclip.classic.primary-nav-order.v1:alice", JSON.stringify(["sales", "blocked", "decisions"]));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const pluginEntry = (slot: string) => <PageNavEntry slot={slot} companyId="c1">{(entry, count) => <a href={entry.to}>{entry.label} {count}</a>}</PageNavEntry>;
  await act(async () => root.render(<MemoryRouter><nav><ClassicNavGroup userId="alice" entries={{ blocked: pluginEntry("blocked"), sales: pluginEntry("sales"), decisions: <a href="/decisions">Decisions</a> }} /></nav><ClassicNavigationSettings userId="alice" /></MemoryRouter>));
  expect(host.querySelectorAll("nav button")).toHaveLength(1);
  await customize(host);
  await act(async () => {
    ctx.pages.provide("blocked", { id: "blocked", component: Page, navigation: { label: "Blocked", to: "/blocked", icon: Icon }, useCount: () => 3 });
    ctx.pages.provide("sales", { id: "sales", component: Page, navigation: { label: "Sales", to: "/sales", icon: Icon }, useCount: () => 2 });
  });
  expect([...host.querySelectorAll("nav a")].map(a => a.textContent)).toEqual(["Sales 2", "Blocked 3", "Decisions"]);
  await act(async () => host.querySelector<HTMLButtonElement>("nav button[aria-label='Hide Sales']")!.click());
  expect(host.querySelector("nav a[href='/sales']")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Show Sales']")!.click());
  expect([...host.querySelectorAll("nav a")].map(a => a.getAttribute("href"))).toEqual(["/sales", "/blocked", "/decisions"]);
  await act(async () => void (await registry.dispose()));
  expect([...host.querySelectorAll("nav a")].map(a => a.textContent)).toEqual(["Decisions"]);
  await act(async () => root.unmount());
  host.remove();
});

it("hides a plugin directly from the classic sidebar and restores it in settings", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><nav><ClassicNavGroup userId="alice" entries={entries} /></nav><ClassicNavigationSettings userId="alice" /></MemoryRouter>));
  await customize(host);
  const hide = host.querySelector<HTMLButtonElement>("nav button[aria-label='Hide Sales']");
  expect(hide).not.toBeNull();
  await act(async () => hide!.click());
  expect(host.querySelector("nav a[href='/sales']")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Show Sales']")!.click());
  expect(host.querySelector("nav a[href='/sales']")).not.toBeNull();
  expect(host.querySelector("nav button[aria-label='Reorder pinned Sales']")).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("applies saved user order and restores hidden plugin links from settings", async () => {
  localStorage.setItem("paperclip.classic.primary-nav-order.v1:alice", JSON.stringify(["sales", "tasks", "blocked", "decisions"]));
  localStorage.setItem("paperclip.coordinator.hidden-nav.v1:alice", JSON.stringify(["blocked"]));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (userId: string) => <MemoryRouter><nav><ClassicNavGroup userId={userId} entries={entries} /></nav><ClassicNavigationSettings userId={userId} /></MemoryRouter>;
  await act(async () => root.render(render("alice")));
  expect([...host.querySelectorAll("nav a")].map(a => a.textContent)).toEqual(["Sales link", "Tasks link", "Decisions link"]);
  const show = host.querySelector<HTMLButtonElement>("button[aria-label='Show Blocked']");
  expect(show).not.toBeNull();
  await act(async () => show!.click());
  expect([...host.querySelectorAll("nav a")].map(a => a.getAttribute("href"))).toEqual(["/sales", "/issues", "/blocked", "/decisions"]);
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Hide Sales']")!.click());
  expect(host.querySelector("nav a[href='/sales']")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Show Sales']")!.click());
  expect(host.querySelector("nav a[href='/sales']")).not.toBeNull();
  await act(async () => root.render(render("bob")));
  expect([...host.querySelectorAll("nav a")].map(a => a.textContent)).toEqual(["Tasks link", "Decisions link", "Blocked link", "Sales link"]);
  await act(async () => root.render(render("alice")));
  expect([...host.querySelectorAll("nav a")].map(a => a.textContent)).toEqual(["Sales link", "Tasks link", "Blocked link", "Decisions link"]);
  await act(async () => root.unmount());
  host.remove();
});

it("shows separate Home and Dashboard entries regardless of the dashboard plugin", async () => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true, writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
  const ctx = new Context();
  const registry = await ctx.plugin(PageRegistry);
  const Icon = () => null;
  const Page = () => null;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const props = {
    userId: "alice", companyId: "c1", allCompanies: false, responsibilitiesHome: false,
    dashboardItem: <a href="/dashboard">Dashboard link</a>, chatItem: null, tasksItem: null, inboxItem: null,
    agentChatEnabled: false, showDecisions: false, attentionCount: 0, showStatusCards: false,
    conferenceRoomChatEnabled: false, showCases: false, showGoalsLink: false, showWorkspacesLink: false,
  };
  await act(async () => root.render(<MemoryRouter><SidebarProvider><nav><ClassicSidebarNavigation {...props} /></nav></SidebarProvider></MemoryRouter>));
  expect(host.querySelector("nav a[href='/C1/home']")?.textContent).toBe("Home");
  expect(host.querySelector("nav a[href='/dashboard']")).not.toBeNull();
  await act(async () => void ctx.pages.provide("dashboard", { id: "dashboard-classic", component: Page, navigation: { label: "Dashboard", to: "/dashboard", icon: Icon } }));
  expect(host.querySelector("nav a[href='/dashboard']")).not.toBeNull();
  await act(async () => void (await registry.dispose()));
  expect(host.querySelector("nav a[href='/dashboard']")).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("mounts starred projects under the Projects nav row (MON-1828)", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const props = {
    userId: "alice", companyId: "c1", allCompanies: false, responsibilitiesHome: false,
    dashboardItem: null, chatItem: null, tasksItem: null, inboxItem: null,
    agentChatEnabled: false, showDecisions: false, attentionCount: 0, showStatusCards: false,
    conferenceRoomChatEnabled: false, showCases: false, showGoalsLink: false, showWorkspacesLink: false,
  };
  await act(async () => root.render(<MemoryRouter><SidebarProvider><nav><ClassicSidebarNavigation {...props} /></nav></SidebarProvider></MemoryRouter>));
  const projectsLink = host.querySelector("nav a[href='/C1/projects']");
  expect(projectsLink).not.toBeNull();
  expect(host.querySelector("nav [data-testid='starred-projects-marker']")).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("lists the Publications page in the classic sidebar only while its plugin provides it", async () => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true, writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
  const ctx = new Context();
  const registry = await ctx.plugin(PageRegistry);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const props = {
    userId: "alice", companyId: "c1", allCompanies: false, responsibilitiesHome: false,
    dashboardItem: null, chatItem: null, tasksItem: null, inboxItem: null,
    agentChatEnabled: false, showDecisions: false, attentionCount: 0, showStatusCards: false,
    conferenceRoomChatEnabled: false, showCases: false, showGoalsLink: false, showWorkspacesLink: false,
  };
  await act(async () => root.render(<MemoryRouter><SidebarProvider><nav><ClassicSidebarNavigation {...props} /></nav></SidebarProvider></MemoryRouter>));
  expect(host.querySelector("nav a[href$='/publications']")).toBeNull();
  await act(async () => void ctx.pages.provide("publications", { id: "publications", component: () => null, navigation: { label: "Publications", to: "/publications", icon: () => null } }));
  expect(host.querySelector("nav a[href$='/publications']")?.textContent).toBe("Publications");
  await act(async () => void (await registry.dispose()));
  expect(host.querySelector("nav a[href$='/publications']")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});
