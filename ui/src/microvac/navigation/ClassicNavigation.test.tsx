// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { ClassicNavGroup, ClassicNavigationSettings } from "./ClassicNavigation";

const entries = {
  tasks: <a href="/issues">Tasks link</a>,
  blocked: <a href="/blocked">Blocked link</a>,
  sales: <a href="/sales">Sales link</a>,
  decisions: <a href="/decisions">Decisions link</a>,
};

afterEach(() => localStorage.clear());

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
