// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { useHiddenBottomBar } from "./useHiddenBottomBar";

afterEach(() => {
  localStorage.clear();
});

function mount(userId: string | null) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useHiddenBottomBar>;
  function Harness() { navigation = useHiddenBottomBar(userId); return null; }
  return {
    async render() { await act(async () => root.render(<Harness />)); return navigation; },
    async unmount() { await act(async () => root.unmount()); host.remove(); },
  };
}

it("starts with nothing hidden", async () => {
  const harness = mount("bar-hide-default");
  const navigation = await harness.render();
  expect(navigation.hidden.size).toBe(0);
  expect(navigation.canHide).toBe(true);
  await harness.unmount();
});

it("toggling an id hides it, and toggling again shows it", async () => {
  const harness = mount("bar-hide-toggle");
  let navigation = await harness.render();
  await act(async () => navigation.toggle("chat"));
  navigation = await harness.render();
  expect(navigation.hidden.has("chat")).toBe(true);
  const saved = JSON.parse(localStorage.getItem("paperclip.coordinator.hidden-bottom-bar.v1:bar-hide-toggle")!);
  expect(saved).toEqual(["chat"]);
  await act(async () => navigation.toggle("chat"));
  navigation = await harness.render();
  expect(navigation.hidden.has("chat")).toBe(false);
  await harness.unmount();
});

it("hides several independent ids without disturbing each other", async () => {
  const harness = mount("bar-hide-multi");
  let navigation = await harness.render();
  await act(async () => navigation.toggle("inbox"));
  navigation = await harness.render();
  await act(async () => navigation.toggle("agents"));
  navigation = await harness.render();
  expect(navigation.hidden.has("inbox")).toBe(true);
  expect(navigation.hidden.has("agents")).toBe(true);
  await act(async () => navigation.toggle("inbox"));
  navigation = await harness.render();
  expect(navigation.hidden.has("inbox")).toBe(false);
  expect(navigation.hidden.has("agents")).toBe(true);
  await harness.unmount();
});

it("reset clears every hidden id for the account", async () => {
  const harness = mount("bar-hide-reset");
  let navigation = await harness.render();
  await act(async () => navigation.toggle("decisions"));
  await act(async () => navigation.toggle("tasks"));
  navigation = await harness.render();
  expect(navigation.hidden.size).toBe(2);
  await act(async () => navigation.reset());
  navigation = await harness.render();
  expect(navigation.hidden.size).toBe(0);
  expect(localStorage.getItem("paperclip.coordinator.hidden-bottom-bar.v1:bar-hide-reset")).toBeNull();
  await harness.unmount();
});

it("does nothing when there is no user id", async () => {
  const harness = mount(null);
  const navigation = await harness.render();
  expect(navigation.canHide).toBe(false);
  await act(async () => navigation.toggle("chat"));
  expect(navigation.hidden.size).toBe(0);
  await harness.unmount();
});
