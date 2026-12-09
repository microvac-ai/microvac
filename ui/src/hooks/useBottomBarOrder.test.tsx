// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { useBottomBarOrder } from "./useBottomBarOrder";

const DEFAULT_ORDER = ["home", "chat", "new-task", "tasks", "agents", "inbox", "decisions"] as const;

afterEach(() => {
  localStorage.clear();
});

function mount(userId: string | null, defaultOrder: readonly string[] = DEFAULT_ORDER) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useBottomBarOrder>;
  function Harness() { navigation = useBottomBarOrder(userId, defaultOrder); return null; }
  return {
    async render() { await act(async () => root.render(<Harness />)); return navigation; },
    async unmount() { await act(async () => root.unmount()); host.remove(); },
  };
}

it("defaults to the full known order when nothing is stored", async () => {
  const harness = mount("bar-order-default");
  const navigation = await harness.render();
  expect(navigation.order).toEqual([...DEFAULT_ORDER]);
  await harness.unmount();
});

it("persists a reordered sequence and reflects it on the next render", async () => {
  const harness = mount("bar-order-persist");
  let navigation = await harness.render();
  await act(async () => navigation.reorder(["decisions", "chat", "home", "tasks", "agents", "inbox", "new-task"]));
  navigation = await harness.render();
  expect(navigation.order).toEqual(["decisions", "chat", "home", "tasks", "agents", "inbox", "new-task"]);
  const saved = JSON.parse(localStorage.getItem("paperclip.coordinator.bottom-bar-order.v1:bar-order-persist")!);
  expect(saved).toEqual(["decisions", "chat", "home", "tasks", "agents", "inbox", "new-task"]);
  await harness.unmount();
});

it("drops unknown ids and appends missing known ids in default order", async () => {
  const key = "paperclip.coordinator.bottom-bar-order.v1:bar-order-stale";
  localStorage.setItem(key, JSON.stringify(["inbox", "ghost-item", "chat"]));
  const harness = mount("bar-order-stale");
  const navigation = await harness.render();
  expect(navigation.order).toEqual(["inbox", "chat", "home", "new-task", "tasks", "agents", "decisions"]);
  await harness.unmount();
});

it("reset clears the stored order, falling back to the default", async () => {
  const harness = mount("bar-order-reset");
  let navigation = await harness.render();
  await act(async () => navigation.reorder(["decisions", "chat", "home", "tasks", "agents", "inbox", "new-task"]));
  navigation = await harness.render();
  expect(navigation.order).toEqual(["decisions", "chat", "home", "tasks", "agents", "inbox", "new-task"]);
  await act(async () => navigation.reset());
  navigation = await harness.render();
  expect(navigation.order).toEqual([...DEFAULT_ORDER]);
  expect(localStorage.getItem("paperclip.coordinator.bottom-bar-order.v1:bar-order-reset")).toBeNull();
  await harness.unmount();
});

it("does nothing when there is no user id", async () => {
  const harness = mount(null);
  const navigation = await harness.render();
  expect(navigation.order).toEqual([...DEFAULT_ORDER]);
  expect(navigation.canCustomize).toBe(false);
  await act(async () => navigation.reorder(["chat", "home", "tasks", "agents", "inbox", "decisions", "new-task"]));
  expect(localStorage.getItem("paperclip.coordinator.bottom-bar-order.v1:null")).toBeNull();
  await harness.unmount();
});
