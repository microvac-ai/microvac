// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { ClassicNavGroup, ClassicNavigationSettings } from "./ClassicNavigation";
import { PageNavEntry } from "@/microvac/pages/PageSlot";

const entries = {
  tasks: <a href="/issues">Tasks link</a>,
  blocked: <a href="/blocked">Blocked link</a>,
  sales: <a href="/sales">Sales link</a>,
  decisions: <a href="/decisions">Decisions link</a>,
};

afterEach(() => localStorage.clear());

it("does not render controls for an unavailable page plugin", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ClassicNavGroup userId="alice" entries={{ sales: <PageNavEntry slot="sales" companyId={null}>{entry => <a href={entry.to}>{entry.label}</a>}</PageNavEntry> }} />));
  expect(host.querySelectorAll("button")).toHaveLength(0);
  await act(async () => root.unmount());
  host.remove();
});

it("hides a plugin directly from the classic sidebar and restores it in settings", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><nav><ClassicNavGroup userId="alice" entries={entries} /></nav><ClassicNavigationSettings userId="alice" /></MemoryRouter>));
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
