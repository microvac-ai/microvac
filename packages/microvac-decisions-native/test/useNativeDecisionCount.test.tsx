// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useNativeDecisionCount } from "../src/useNativeDecisions.js";
import { fake } from "./fake-ui.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

function Probe({ companyId, allCompanies }: { companyId: string | null; allCompanies?: boolean }) {
  const count = useNativeDecisionCount({ companyId, allCompanies });
  return createElement("span", { "data-testid": "count" }, String(count));
}

async function render(props: { companyId: string | null; allCompanies?: boolean }) {
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(Probe, props));
  });
}

beforeEach(() => {
  fake.reset();
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("useNativeDecisionCount", () => {
  it("counts the single selected company's open decisions outside All companies mode", async () => {
    fake.feeds.company = [{
      id: "approval:1",
      sourceKind: "approval",
      subject: { id: "1", title: "Decide 1", identifier: null, href: null },
      whyNow: "Because 1",
      dismissalKey: "attention:approval:1",
      dismissal: null,
      activityAt: "2026-12-02T09:00:00Z",
      createdAt: "2026-12-02T09:00:00Z",
      relatedIssue: null,
      project: null,
      originAgentName: "Hermes",
      archivedAt: null,
      snoozedUntil: null,
      detail: { kind: "approval", approvalType: "hire_agent" },
      severity: "medium",
    } as never];
    await render({ companyId: "c1" });
    expect(container.querySelector("[data-testid='count']")?.textContent).toBe("1");
  });

  it("is undefined without a selected company outside All companies mode", async () => {
    await render({ companyId: null });
    expect(container.querySelector("[data-testid='count']")?.textContent).toBe("undefined");
  });

  it("counts across every company in All companies mode, even without a selected company", async () => {
    fake.multiCompanyItems = [
      {
        id: "approval:a",
        sourceKind: "approval",
        subject: { id: "a", title: "Decide A", identifier: null, href: null },
        whyNow: "Because A",
        dismissalKey: "attention:approval:a",
        dismissal: null,
        activityAt: "2026-12-02T09:00:00Z",
        createdAt: "2026-12-02T09:00:00Z",
        relatedIssue: null,
        project: null,
        originAgentName: "Hermes",
        archivedAt: null,
        snoozedUntil: null,
        detail: { kind: "approval", approvalType: "hire_agent" },
        severity: "medium",
        companyId: "c2",
      },
      {
        id: "approval:b",
        sourceKind: "approval",
        subject: { id: "b", title: "Decide B", identifier: null, href: null },
        whyNow: "Because B",
        dismissalKey: "attention:approval:b",
        dismissal: null,
        activityAt: "2026-12-03T09:00:00Z",
        createdAt: "2026-12-03T09:00:00Z",
        relatedIssue: null,
        project: null,
        originAgentName: "Hermes",
        archivedAt: null,
        snoozedUntil: null,
        detail: { kind: "approval", approvalType: "hire_agent" },
        severity: "medium",
        companyId: "c3",
      },
    ] as never;
    await render({ companyId: null, allCompanies: true });
    expect(container.querySelector("[data-testid='count']")?.textContent).toBe("2");
  });
});
