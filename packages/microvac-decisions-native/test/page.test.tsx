// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DecisionsPage } from "../src/page.js";
import type { AttentionItem } from "../src/types.js";
import { fake } from "./fake-ui.js";
import { installTextLayout } from "./layout.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

function card(id: string, createdAt: string, extra: Partial<AttentionItem> = {}): AttentionItem {
  return {
    id: `approval:${id}`,
    sourceKind: "approval",
    subject: { id, title: `Decide ${id}`, identifier: null, href: null },
    whyNow: `Because ${id}`,
    dismissalKey: `attention:approval:${id}`,
    dismissal: null,
    activityAt: createdAt,
    createdAt,
    relatedIssue: { id: `issue-${id}`, title: null, identifier: `MON-${id}`, href: `/MON/issues/MON-${id}` },
    project: null,
    originAgentName: "Hermes",
    archivedAt: null,
    snoozedUntil: null,
    detail: { kind: "approval", approvalType: "hire_agent" },
    severity: "medium",
    ...extra,
  };
}

async function render() {
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(DecisionsPage));
  });
}

function openCard() {
  return container.querySelector("article[data-open]")?.getAttribute("data-decision-key") ?? null;
}

async function press(key: string, target: EventTarget = window) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

beforeEach(() => {
  fake.reset();
  localStorage.clear();
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("native Decisions page", () => {
  it("groups by subject by default, and by project when no company has subjects", async () => {
    fake.feeds.company = [card("a", "2026-12-02T09:00:00Z"), card("b", "2026-12-03T09:00:00Z"), card("c", "2026-12-01T09:00:00Z")];
    fake.subjects = { "issue-a": { id: "s1", title: "New shop" }, "issue-b": { id: "s1", title: "New shop" } };
    const headings = () => [...container.querySelectorAll("section h2")].map((heading) => heading.textContent);
    await render();
    expect(headings()).toEqual([expect.stringContaining("New shop"), expect.stringContaining("No subject")]);
    await act(async () => { fake.subjects = null; fake.publish({}); });
    expect(headings()).toEqual([expect.stringContaining("No project")]);
    expect(container.querySelector("option[value='subject']")).toBeNull();
  });
  it("shows, filters and groups response effort alongside categories", async () => {
    fake.feeds.company = [card("medium", "2026-12-02T09:00:00Z"), card("quick", "2026-12-02T09:00:00Z", { sourceKind: "join_request" })];
    await render();
    expect(container.textContent).toContain("Response effort: Quick");
    expect(container.textContent).toContain("Response effort: Medium");
    const grouping = [...container.querySelectorAll("select")].find((select) => [...select.options].some((option) => option.value === "effort"))!;
    await act(async () => { grouping.value = "effort"; grouping.dispatchEvent(new Event("change", { bubbles: true })); });
    expect([...container.querySelectorAll("section h2")].map((h) => h.textContent)).toEqual([expect.stringContaining("Quick"), expect.stringContaining("Medium")]);
    const quick = container.querySelector<HTMLInputElement>("input[value='quick']")!;
    await act(async () => quick.click());
    expect(container.querySelector("[data-decision-key='join_request:quick']")).not.toBeNull();
    expect(container.querySelector("[data-decision-key='approval:medium']")).toBeNull();
  });
  it("combines the category and multi-select effort filters and keeps unknown visible", async () => {
    fake.feeds.company = [
      card("question", "2026-12-02T09:00:00Z", { sourceKind: "issue_thread_interaction", subject: { id: "question", title: "Question", identifier: null, href: null, metadata: { kind: "ask_user_questions" } }, detail: null }),
      card("approval", "2026-12-02T09:00:00Z"),
    ];
    await render();
    expect(container.textContent).toContain("Response effort: Not estimated");
    const unknown = container.querySelector<HTMLInputElement>("input[value='unknown']")!;
    const medium = container.querySelector<HTMLInputElement>("input[value='medium']")!;
    await act(async () => { unknown.click(); medium.click(); });
    const category = container.querySelector<HTMLSelectElement>("select[aria-label='Filter by category']")!;
    await act(async () => { category.value = "question"; category.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.querySelector("[data-decision-key='issue_thread_interaction:question']")).not.toBeNull();
    expect(container.querySelector("[data-decision-key='approval:approval']")).toBeNull();
  });
  it("keeps healthy company cards visible and warns when another company fails", async () => {
    fake.locationPath = "/ALL-COMPANIES/decisions";
    fake.multiCompanyItems = [card("ok", "2026-12-02T09:00:00Z", { companyId: "c2", companyName: "Engawa", companyIssuePrefix: "ENG" })];
    fake.failedCompanies = [{ id: "c1", name: "Monolith", issuePrefix: "MON" }];
    await render();
    expect(container.querySelector("[data-decision-key='c2:approval:ok']")).not.toBeNull();
    expect(container.querySelector("[role='alert']")?.textContent).toContain("Monolith (MON)");
    expect(container.querySelector("[role='alert']")?.textContent).toContain("Retry");
  });
  it("renders all-company decisions in native cards and scopes card actions to each item's company", async () => {
    fake.locationPath = "/ALL-COMPANIES/decisions";
    fake.multiCompanyItems = [
      card("shared", "2026-12-02T09:00:00Z", { companyId: "c2", companyName: "Engawa", companyIssuePrefix: "ENG" }),
      card("other", "2026-12-03T09:00:00Z", { companyId: "c3", companyName: "Sakura", companyIssuePrefix: "SAK" }),
    ];
    await render();
    const engawa = container.querySelector("[data-decision-key='c2:approval:shared']")!;
    const sakura = container.querySelector("[data-decision-key='c3:approval:other']")!;
    expect(engawa).not.toBeNull();
    expect(engawa.querySelector("[data-company-chip]")?.textContent).toBe("ENG");
    expect(sakura.querySelector("[data-company-chip]")?.textContent).toBe("SAK");
    const action = container.querySelector("[data-decision-key='c2:approval:shared'] button[aria-label='More actions']") as HTMLElement;
    await act(async () => action.click());
    const oneWeek = [...container.querySelectorAll("[data-decision-key='c2:approval:shared'] button")].find((button) => button.textContent === "One week");
    await act(async () => (oneWeek as HTMLElement).click());
    expect(fake.snoozedCompanies).toEqual(["c2"]);
  });

  it("tints the full card with the configured decision type (MON-1410 round 6: not just a rail)", async () => {
    fake.decisionTypeColorPrefs.enabled = true;
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z", {
      sourceKind: "issue_thread_interaction",
      subject: { id: "1", title: "Question", identifier: null, href: null, metadata: { kind: "ask_user_questions" } },
    })];
    await render();
    const article = container.querySelector("article");
    expect(article?.getAttribute("style")).toContain("--fake-blue-bg");
    expect(article?.getAttribute("style")).toContain("--fake-blue-border");
    expect(container.querySelector("article [data-decision-rail]")).toBeNull();
  });
  it("falls back to the plain rail when the type-colour setting is off", async () => {
    fake.decisionTypeColorPrefs.enabled = false;
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z", {
      sourceKind: "issue_thread_interaction",
      subject: { id: "1", title: "Question", identifier: null, href: null, metadata: { kind: "ask_user_questions" } },
    })];
    await render();
    expect(container.querySelector("article [data-decision-rail]")).not.toBeNull();
  });
  it("lists every decision once, oldest first, marking the ones for the viewer, with a counter", async () => {
    fake.feeds.mine = [card("2", "2026-12-02T10:00:00Z")];
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z")];
    await render();
    const keys = [...container.querySelectorAll("article")].map((article) => article.getAttribute("data-decision-key"));
    expect(keys).toEqual(["approval:1", "approval:2"]);
    expect(container.querySelector("[data-testid='decisions-left']")?.textContent).toBe("2 left");
    expect(container.querySelector("[data-decision-key='approval:2']")?.textContent).toContain("For you");
    expect(container.querySelector("[data-decision-key='approval:1']")?.textContent).toContain("Anyone");
    expect(container.querySelector("[data-company-chip]")).toBeNull();
    expect(openCard()).toBe("approval:1");
  });

  it("opens the next card in place once a card is answered, then shows the empty state", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z")];
    await render();
    await act(async () => (container.querySelector("[data-answer-form='approval:1'] [data-variant='default']") as HTMLElement).click());
    expect(openCard()).toBe("approval:2");
    expect(container.querySelector("[data-testid='decisions-left']")?.textContent).toBe("1 left");
    await act(async () => (container.querySelector("[data-answer-form='approval:2'] [data-variant='default']") as HTMLElement).click());
    expect(container.querySelector("[data-testid='decisions-empty']")).not.toBeNull();
  });

  it("answers from the keyboard: 1–9 pick, Enter sends, J/K move, ? toggles the help", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z"), card("3", "2026-12-02T11:00:00Z")];
    await render();
    await press("j");
    expect(openCard()).toBe("approval:2");
    await press("k");
    expect(openCard()).toBe("approval:1");
    await press("2");
    expect(container.querySelector("[data-answer-form='approval:1'] [aria-checked='true']")?.textContent).toBe("No");
    expect(container.querySelector("[data-answer-form='approval:1'] [role='radio']")?.getAttribute("data-microvac-kbd")).toBe("1");
    await press("Enter");
    expect(openCard()).toBe("approval:2");
    await press("?");
    expect(container.querySelector("[role='dialog'][aria-label='Keyboard shortcuts']")).not.toBeNull();
    await press("Escape");
    expect(container.querySelector("[role='dialog'][aria-label='Keyboard shortcuts']")).toBeNull();
  });

  it("keeps shortcuts off while a text field has focus", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z")];
    await render();
    const input = container.appendChild(document.createElement("textarea"));
    await press("j", input);
    expect(openCard()).toBe("approval:1");
  });

  it("snoozes from the card menu and wakes snoozed cards from their collapsed section", async () => {
    fake.feeds.company = [
      card("1", "2026-12-02T09:00:00Z"),
      card("2", "2026-12-02T10:00:00Z", { snoozedUntil: "2999-01-01T09:00:00.000Z" }),
    ];
    await render();
    await press("s");
    expect(container.querySelector("[data-decision-key='approval:1'] [data-menu-open]")?.getAttribute("data-menu-open")).toBe("true");
    const oneWeek = [...container.querySelectorAll("[data-decision-key='approval:1'] button")].find((button) => button.textContent === "One week");
    await act(async () => (oneWeek as HTMLElement).click());
    expect(fake.snoozed.map(([id]) => id)).toEqual(["approval:1"]);

    expect(container.querySelector("[data-decision-key='approval:2']")).toBeNull();
    const section = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Snoozed"));
    expect(section?.textContent).toContain("Snoozed 1");
    await act(async () => (section as HTMLElement).click());
    const wake = [...container.querySelectorAll("[data-decision-key='approval:2'] button")].find((button) => button.textContent === "Wake up");
    await act(async () => (wake as HTMLElement).click());
    expect(fake.woken).toEqual(["approval:2"]);
  });

  it("opens a legacy push link for a company-scoped item", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z", { companyId: "c1" }), card("2", "2026-12-02T10:00:00Z", { companyId: "c1" })];
    fake.search = new URLSearchParams("card=approval:2");
    await render();
    expect(openCard()).toBe("c1:approval:2");
    expect(fake.toasts).toEqual([]);
  });

  it("opens the card a notification points at, and says so when it was answered meanwhile", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z")];
    fake.search = new URLSearchParams("card=approval:2");
    await render();
    expect(openCard()).toBe("approval:2");
    expect(fake.search.get("card")).toBeNull();
    expect(fake.toasts).toEqual([]);

    act(() => root?.unmount());
    fake.search = new URLSearchParams("card=approval:9");
    await render();
    expect(fake.toasts.map((toast) => toast.title)).toEqual(["This decision was already answered"]);
    expect(openCard()).toBe("approval:1");
  });

  it("links project headings to their projects without linking the no-project group", async () => {
    const project = { id: "p1", name: "Microvac", color: "#f80", icon: null };
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z", { project }), card("2", "2026-12-02T10:00:00Z")];
    await render();
    const headings = container.querySelectorAll("h2");
    expect(headings[0]?.querySelector("a")?.getAttribute("href")).toBe("/projects/p1");
    expect(headings[1]?.querySelector("a")).toBeNull();
  });

  it("links all-company project headings to the project's company", async () => {
    fake.locationPath = "/ALL-COMPANIES/decisions";
    fake.multiCompanyItems = [card("1", "2026-12-02T09:00:00Z", {
      companyId: "c2", companyName: "Engawa", companyIssuePrefix: "ENG",
      project: { id: "p2", name: "Engawa", color: null, icon: null },
    })];
    await render();
    expect(container.querySelector("h2 a")?.getAttribute("href")).toBe("/ENG/projects/p2");
  });

  it("does not route an all-company project to an unknown company", async () => {
    fake.locationPath = "/ALL-COMPANIES/decisions";
    fake.multiCompanyItems = [card("1", "2026-12-02T09:00:00Z", {
      companyId: "c2", project: { id: "p2", name: "Engawa", color: null, icon: null },
    })];
    await render();
    expect(container.querySelector("h2")?.textContent).toContain("Engawa");
    expect(container.querySelector("h2 a")).toBeNull();
  });

  it("groups and filters decisions by category", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z", { sourceKind: "issue_thread_interaction" })];
    await render();
    const grouping = container.querySelector("select") as HTMLSelectElement;
    await act(async () => { grouping.value = "category"; grouping.dispatchEvent(new Event("change", { bubbles: true })); });
    expect([...container.querySelectorAll("h2")].map((heading) => heading.textContent)).toEqual(["Questions1", "Reviews and approvals1"]);
    const filter = container.querySelector("select[aria-label='Filter by category']") as HTMLSelectElement;
    await act(async () => { filter.value = "question"; filter.dispatchEvent(new Event("change", { bubbles: true })); });
    expect([...container.querySelectorAll("article")].map((article) => article.getAttribute("data-decision-key"))).toEqual(["issue_thread_interaction:2"]);
  });

  it("hides other categories when a filter is selected", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z", { sourceKind: "issue_thread_interaction" })];
    await render();
    const filter = container.querySelector("select[aria-label='Filter by category']") as HTMLSelectElement;
    await act(async () => { filter.value = "question"; filter.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.querySelector("[data-decision-key='approval:1']")).toBeNull();
  });

  it("groups by project with cards without a project last, and remembers the grouping", async () => {
    const project = { id: "p1", name: "Microvac", color: "#f80", icon: null };
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z"), card("2", "2026-12-02T10:00:00Z", { project })];
    await render();
    const headings = [...container.querySelectorAll("h2")].map((heading) => heading.textContent);
    expect(headings[0]).toContain("Microvac");
    expect(headings[1]).toContain("No project");
    const select = container.querySelector("select") as HTMLSelectElement;
    await act(async () => {
      select.value = "none";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelectorAll("h2")).toHaveLength(0);
    expect(localStorage.getItem("microvac.decisions.grouping")).toBe("none");
  });

  it("folds a long question so the answer controls follow it, and unfolds it on Show more", async () => {
    const restoreLayout = installTextLayout();
    try {
      const prompt = "Publier ces deux posts : ".concat("Texte complet du post LinkedIn. ".repeat(30));
      fake.feeds.company = [card("1", "2026-12-02T09:00:00Z", { subject: { id: "1", title: "Publier 2 posts", identifier: null, href: null, metadata: { prompt } } })];
      await render();
      const form = container.querySelector("[data-answer-form='approval:1']")!;
      const note = form.querySelector<HTMLElement>("[data-decision-note]")!;
      expect(note.getAttribute("data-microvac-fold")).toBe("overflow");
      const toggle = note.nextElementSibling as HTMLButtonElement;
      expect(toggle.textContent).toBe("Show more");
      expect(toggle.nextElementSibling?.getAttribute("role")).toBe("radio");
      expect(form.querySelector("[data-variant='default']")?.textContent).toBe("Send");
      await act(async () => toggle.click());
      expect(note.getAttribute("data-microvac-fold")).toBe("expanded");
      expect(toggle.textContent).toBe("Show less");
    } finally {
      restoreLayout();
    }
  });

  it("MON-1238: gives every card a 4px tone rail and a tinted source icon", async () => {
    fake.feeds.company = [card("1", "2026-12-02T09:00:00Z")];
    await render();
    const article = container.querySelector("[data-decision-key='approval:1']") as HTMLElement;
    const rail = article.querySelector("span.bg-sky-500");
    expect(rail).not.toBeNull();
    expect(article.querySelector("svg[data-source-icon='approval']")).not.toBeNull();
  });

  it("MON-1238: shows a severity badge only for critical/high cards, not medium/low", async () => {
    fake.feeds.company = [
      card("1", "2026-12-02T09:00:00Z", { severity: "critical" }),
      card("2", "2026-12-02T10:00:00Z", { severity: "medium" }),
    ];
    await render();
    const critical = container.querySelector("[data-decision-key='approval:1'] [data-testid='decision-severity-badge']");
    const medium = container.querySelector("[data-decision-key='approval:2'] [data-testid='decision-severity-badge']");
    expect(critical?.textContent).toBe("critical");
    expect(medium).toBeNull();
  });

  it("MON-1244: hides the decision-type colour dot when the company preference is disabled", async () => {
    fake.decisionTypeColorPrefs = { enabled: false, colors: { grill_question: "blue", gate_confirmation: "violet", artifact_validation: "green" } };
    fake.feeds.company = [
      card("1", "2026-12-02T09:00:00Z", {
        sourceKind: "issue_thread_interaction",
        subject: { id: "1", title: "Décider", identifier: null, href: null, metadata: { kind: "ask_user_questions" } },
      }),
    ];
    await render();
    expect(container.querySelector("[data-testid='decision-type-color-dot']")).toBeNull();
  });

  it("MON-1244: shows the decision-type colour dot, hued per bucket, once the company preference is enabled", async () => {
    fake.decisionTypeColorPrefs = { enabled: true, colors: { grill_question: "blue", gate_confirmation: "violet", artifact_validation: "green" } };
    fake.feeds.company = [
      card("1", "2026-12-02T09:00:00Z", {
        sourceKind: "issue_thread_interaction",
        subject: { id: "1", title: "Décider", identifier: null, href: null, metadata: { kind: "ask_user_questions" } },
      }),
    ];
    await render();
    const dot = container.querySelector<HTMLElement>("[data-testid='decision-type-color-dot']");
    expect(dot).not.toBeNull();
    expect(dot!.style.backgroundColor).toBe("var(--fake-blue)");
  });
});
