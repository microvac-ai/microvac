// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { usePrimaryNavOrder } from "./usePrimaryNavOrder";

const DEFAULT_ORDER = ["dashboard", "chat", "tasks", "inbox", "blocked"] as const;

afterEach(() => {
  localStorage.clear();
});

function mount(userId: string | null, defaultOrder: readonly string[] = DEFAULT_ORDER) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof usePrimaryNavOrder>;
  function Harness() { navigation = usePrimaryNavOrder(userId, defaultOrder); return null; }
  return {
    async render() { await act(async () => root.render(<Harness />)); return navigation; },
    async unmount() { await act(async () => root.unmount()); host.remove(); },
  };
}

it("defaults to the full known order when nothing is stored", async () => {
  const harness = mount("order-default");
  const navigation = await harness.render();
  expect(navigation.order).toEqual([...DEFAULT_ORDER]);
  await harness.unmount();
});

it("persists a reordered sequence and reflects it on the next render", async () => {
  const harness = mount("order-persist");
  let navigation = await harness.render();
  await act(async () => navigation.reorder(["blocked", "chat", "dashboard", "tasks", "inbox"]));
  navigation = await harness.render();
  expect(navigation.order).toEqual(["blocked", "chat", "dashboard", "tasks", "inbox"]);
  const saved = JSON.parse(localStorage.getItem("paperclip.coordinator.primary-nav-order.v1:order-persist")!);
  expect(saved).toEqual(["blocked", "chat", "dashboard", "tasks", "inbox"]);
  await harness.unmount();
});

it("drops unknown ids and appends missing known ids in default order", async () => {
  const key = "paperclip.coordinator.primary-nav-order.v1:order-stale";
  localStorage.setItem(key, JSON.stringify(["inbox", "ghost-item", "chat"]));
  const harness = mount("order-stale");
  const navigation = await harness.render();
  expect(navigation.order).toEqual(["inbox", "chat", "dashboard", "tasks", "blocked"]);
  await harness.unmount();
});

it("reset clears the stored order, falling back to the default", async () => {
  const harness = mount("order-reset");
  let navigation = await harness.render();
  await act(async () => navigation.reorder(["blocked", "chat", "dashboard", "tasks", "inbox"]));
  navigation = await harness.render();
  expect(navigation.order).toEqual(["blocked", "chat", "dashboard", "tasks", "inbox"]);
  await act(async () => navigation.reset());
  navigation = await harness.render();
  expect(navigation.order).toEqual([...DEFAULT_ORDER]);
  expect(localStorage.getItem("paperclip.coordinator.primary-nav-order.v1:order-reset")).toBeNull();
  await harness.unmount();
});

it("does nothing when there is no user id", async () => {
  const harness = mount(null);
  const navigation = await harness.render();
  expect(navigation.order).toEqual([...DEFAULT_ORDER]);
  expect(navigation.canCustomize).toBe(false);
  await act(async () => navigation.reorder(["chat", "dashboard", "tasks", "inbox", "blocked"]));
  expect(localStorage.getItem("paperclip.coordinator.primary-nav-order.v1:null")).toBeNull();
  await harness.unmount();
});
