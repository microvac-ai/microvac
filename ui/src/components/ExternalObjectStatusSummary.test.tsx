// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { ExternalObjectSummary, ExternalObjectSummaryItem } from "@paperclipai/shared";

import { ExternalObjectStatusSummary } from "./ExternalObjectStatusSummary";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root!.render(node));
  return container;
}

afterEach(() => {
  if (root) flushSync(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

function makeItem(overrides: Partial<ExternalObjectSummaryItem>): ExternalObjectSummaryItem {
  return {
    id: "obj-1",
    providerKey: "github",
    objectType: "pull_request",
    displayKey: "owner/repo#1",
    iconKey: "github",
    displayTitle: "Fix the thing",
    statusIconKey: null,
    statusCategory: "open",
    statusTone: "info",
    liveness: "fresh",
    isTerminal: false,
    ...overrides,
  };
}

function makeSummary(item: ExternalObjectSummaryItem): ExternalObjectSummary {
  return {
    total: 1,
    byStatusCategory: { [item.statusCategory]: 1 },
    byLiveness: { [item.liveness]: 1 },
    highestSeverity: item.statusTone,
    objects: [item],
    staleCount: item.liveness === "stale" ? 1 : 0,
  } as ExternalObjectSummary;
}

describe("ExternalObjectStatusSummary", () => {
  // MON-1306: a merged PR resolves server-side to the `succeeded` status
  // category (there is no dedicated "merged" category), so the badge must
  // special-case `statusIconKey === "git-merge"` onto the violet tone instead
  // of reading `succeeded` straight off the category map — else the pill
  // stays green forever after merge, in every issue-list row that shows it.
  it("renders the merged badge as violet, not green, for a merged PR", () => {
    const summary = makeSummary(
      makeItem({ statusCategory: "succeeded", statusTone: "success", statusIconKey: "git-merge", isTerminal: true }),
    );

    const el = render(<ExternalObjectStatusSummary summary={summary} compact />);
    const badge = el.querySelector('[data-external-status="succeeded"]');

    expect(badge).not.toBeNull();
    expect(badge!.className).toContain("text-violet-700");
    expect(badge!.className).not.toContain("text-green-700");
  });

  it("still renders the green badge for a non-merged succeeded object", () => {
    const summary = makeSummary(
      makeItem({ statusCategory: "succeeded", statusTone: "success", statusIconKey: "check-circle" }),
    );

    const el = render(<ExternalObjectStatusSummary summary={summary} compact />);
    const badge = el.querySelector('[data-external-status="succeeded"]');

    expect(badge).not.toBeNull();
    expect(badge!.className).toContain("text-green-700");
  });
});
