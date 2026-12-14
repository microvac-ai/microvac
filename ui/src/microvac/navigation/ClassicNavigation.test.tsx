// @vitest-environment jsdom
import { Context } from "@deepseek-ai/cordis";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { ClassicNavGroup, ClassicNavigationSettings } from "./ClassicNavigation";
import { PageNavEntry } from "@/microvac/pages/PageSlot";
import { PageRegistry } from "@/microvac/pages/registry";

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
