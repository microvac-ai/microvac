// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AttentionItem } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ triage: [] as unknown[][], restore: [] as unknown[][], list: [] as unknown[][] }));

vi.mock("@/api/decisionQueues", () => ({
  decisionQueuesApi: { updateTriage: async (...args: unknown[]) => void calls.triage.push(args) },
}));
vi.mock("@/api/inboxDismissals", () => ({
  inboxDismissalsApi: { restore: async (...args: unknown[]) => void calls.restore.push(args) },
}));
vi.mock("@/api/attention", () => ({
  attentionApi: { list: async (...args: unknown[]) => (calls.list.push(args), { items: [] }) },
}));
const form = (name: string) => (props: Record<string, unknown>) =>
  createElement("p", { "data-form": name, "data-presentation": String(props.presentation ?? "") }, name);
vi.mock("@/components/AttentionInteractionResolver", () => ({ AttentionInteractionResolver: form("interaction") }));
vi.mock("@/components/DecisionResolver", () => ({ DecisionResolver: form("decision") }));
vi.mock("@/components/AttentionQueueRow", () => ({ ApprovalResolver: form("approval"), JoinRequestResolver: form("join-request") }));
vi.mock("@/components/AttentionInlineVerbs", () => ({ BudgetAlertActions: form("budget") }));

import { decisions } from "./decisions";
import { microvacUi } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  calls.triage.length = 0;
  calls.restore.length = 0;
  calls.list.length = 0;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

function item(sourceKind: AttentionItem["sourceKind"], extra: Partial<AttentionItem> = {}): AttentionItem {
  return {
    id: `${sourceKind}:1`,
    sourceKind,
    subject: { id: "s1", title: "Pick one", href: null, metadata: { issueId: "issue-1" } },
    relatedIssue: null,
    snoozedUntil: null,
    dismissal: null,
    dismissalKey: `attention:${sourceKind}:s1`,
    ...extra,
  } as unknown as AttentionItem;
}

async function renderForm(value: AttentionItem) {
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(decisions.AnswerForm, { item: value, companyId: "c1" }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return container.querySelector("[data-form]");
}

describe("Microvac UI decisions", () => {
  it("is part of Microvac UI 1.1", () => {
    expect(microvacUi.decisions).toBe(decisions);
    expect(microvacUi.satisfies(microvacUi.version, "^1.1.0")).toBe(true);
    expect(typeof microvacUi.useQueries).toBe("function");
    expect(microvacUi.MarkdownBody).toBeTruthy();
    expect(microvacUi.DropdownMenuItem).toBeTruthy();
  });

  it("answers an agent card with the upstream interaction form in the compact, answer-first layout, nested in the row's own shell (MON-1410 round 9)", async () => {
    const shown = await renderForm(item("issue_thread_interaction"));
    expect(shown?.getAttribute("data-form")).toBe("interaction");
    expect(shown?.getAttribute("data-presentation")).toBe("coordinator-decision-nested");
  });

  it("picks the upstream form of each native approval", async () => {
    expect((await renderForm(item("approval")))?.getAttribute("data-presentation")).toBe("card");
    act(() => root?.unmount());
    expect((await renderForm(item("join_request")))?.getAttribute("data-form")).toBe("join-request");
    act(() => root?.unmount());
    expect((await renderForm(item("budget_alert")))?.getAttribute("data-form")).toBe("budget");
    act(() => root?.unmount());
    expect((await renderForm(item("decision")))?.getAttribute("data-form")).toBe("decision");
  });

  it("snoozes through decision triage and wakes both triage and Inbox snoozes", async () => {
    await decisions.snooze("c1", item("approval"), "2026-12-03T08:00:00.000Z");
    expect(calls.triage).toEqual([["c1", "approval", "s1", { snoozedUntil: "2026-12-03T08:00:00.000Z" }]]);

    calls.triage.length = 0;
    await decisions.wake(
      "c1",
      item("approval", {
        snoozedUntil: "2026-12-03T08:00:00.000Z",
        dismissal: { isActive: true, kind: "snooze" } as AttentionItem["dismissal"],
      }),
    );
    expect(calls.triage).toEqual([["c1", "approval", "s1", { snoozedUntil: null }]]);
    expect(calls.restore).toEqual([["c1", "attention:approval:s1"]]);
  });

  it("reads the attention feed with the caller's query", async () => {
    await decisions.listAttention("c1", { view: "mine", all: true, includeDismissed: true });
    expect(calls.list).toEqual([["c1", { view: "mine", all: true, includeDismissed: true }]]);
  });
});
