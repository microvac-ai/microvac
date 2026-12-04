import { expect, it } from "vitest";
import { getVisiblePrimaryNavIds, mergeVisibleOrder, PRIMARY_NAV_ORDER } from "./CoordinatorSidebar";

it("keeps dashboard only while Responsibilities is on", () => {
  expect(getVisiblePrimaryNavIds([...PRIMARY_NAV_ORDER], new Set(), true)).toEqual(
    ["dashboard", "chat", "tasks", "inbox", "blocked"],
  );
  expect(getVisiblePrimaryNavIds([...PRIMARY_NAV_ORDER], new Set(), false)).toEqual(
    ["chat", "tasks", "inbox", "blocked"],
  );
});

it("drops ids a person hid, independent of the gated-off dashboard row", () => {
  expect(getVisiblePrimaryNavIds([...PRIMARY_NAV_ORDER], new Set(["chat", "blocked"]), true)).toEqual(
    ["dashboard", "tasks", "inbox"],
  );
});

it("respects the stored order, not just the default order", () => {
  expect(getVisiblePrimaryNavIds(["blocked", "chat", "dashboard", "tasks", "inbox"], new Set(["inbox"]), true)).toEqual(
    ["blocked", "chat", "dashboard", "tasks"],
  );
});

it("merge reinserts a reordered visible subsequence while leaving hidden ids in their slot", () => {
  const fullOrder = ["blocked", "chat", "dashboard", "tasks", "inbox"];
  const visibleIds = ["blocked", "chat", "tasks", "inbox"]; // dashboard hidden or gated off
  const nextVisibleOrder = ["inbox", "blocked", "chat", "tasks"];
  expect(mergeVisibleOrder(fullOrder, visibleIds, nextVisibleOrder)).toEqual(
    ["inbox", "blocked", "dashboard", "chat", "tasks"],
  );
});

it("merge is a no-op when the visible subsequence doesn't change", () => {
  const fullOrder = [...PRIMARY_NAV_ORDER];
  expect(mergeVisibleOrder(fullOrder, fullOrder, fullOrder)).toEqual(fullOrder);
});
