// @vitest-environment jsdom

import { act as reactAct, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { IssueThreadInteractionCard } from "./IssueThreadInteractionCard";
import { ThemeProvider } from "../context/ThemeContext";
import { TooltipProvider } from "./ui/tooltip";
import type { IssueThreadInteraction } from "@paperclipai/shared";
import {
  pendingAskUserQuestionsInteraction,
  genericPendingRequestConfirmationInteraction,
  pendingRequestItemVerdictsInteraction,
  pendingSuggestedTasksInteraction,
  issueThreadInteractionFixtureMeta,
} from "../fixtures/issueThreadInteractionFixtures";

/**
 * MON-1244 — dedicated suite for the opt-in "colour by decision type" dot,
 * kept separate from IssueThreadInteractionCard.test.tsx so each test can
 * control the company-wide `decisionTypeColorPrefs` mock without disturbing
 * that file's 100+ existing cases (which already cover the dot's absence by
 * mocking `selectedCompany: null`, i.e. the disabled default — see MON-1244
 * non-regression note there).
 */
const companyMock = vi.hoisted(() => ({
  decisionTypeColorPrefs: undefined as
    | { enabled: boolean; colors: Record<string, string> }
    | undefined,
}));

vi.mock("@/context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: issueThreadInteractionFixtureMeta.companyId,
    selectedCompany: companyMock.decisionTypeColorPrefs
      ? { decisionTypeColorPrefs: companyMock.decisionTypeColorPrefs }
      : null,
  }),
}));
vi.mock("@/context/BreadcrumbContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../context/BreadcrumbContext")>()),
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));
vi.mock("@/context/ToastContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../context/ToastContext")>()),
  useToast: () => ({ pushToast: vi.fn() }),
}));
vi.mock("@/lib/router", () => ({
  useParams: () => ({}),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  if (typeof reactAct === "function") {
    await reactAct(callback);
    return;
  }
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function renderCard(interaction: IssueThreadInteraction, presentationVariant?: "coordinator-decision" | "coordinator-decision-nested") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  act(() => {
    root?.render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ThemeProvider>
            <IssueThreadInteractionCard interaction={interaction} presentationVariant={presentationVariant} />
          </ThemeProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });

  return container;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  companyMock.decisionTypeColorPrefs = undefined;
});

describe("IssueThreadInteractionCard decision-type colour accent (MON-1244/MON-1336)", () => {
  it("renders no accent when the company setting is disabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: false,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction);
    expect(el.querySelector('[data-testid="interaction-status-badge"]')).not.toBeNull();
    expect(el.querySelector("[data-decision-accent-type]")).toBeNull();
  });

  it("tints the whole shell for a grill question when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "red", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction);
    const shell = el.querySelector('[data-decision-accent-type="grill_question"]') as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.style.backgroundColor).toBe("var(--decision-card-tint-red-bg)");
    expect(shell?.style.borderColor).toBe("var(--decision-card-tint-red-border)");
  });

  it("tints the whole shell for a gate confirmation when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "green", artifact_validation: "violet" },
    };
    const el = renderCard(genericPendingRequestConfirmationInteraction);
    const shell = el.querySelector('[data-decision-accent-type="gate_confirmation"]') as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.style.backgroundColor).toBe("var(--decision-card-tint-green-bg)");
    expect(shell?.style.borderColor).toBe("var(--decision-card-tint-green-border)");
  });

  it("tints the whole shell for an artifact validation when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "neutral" },
    };
    const el = renderCard(pendingRequestItemVerdictsInteraction);
    const shell = el.querySelector('[data-decision-accent-type="artifact_validation"]') as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.style.backgroundColor).toBe("var(--decision-card-tint-neutral-bg)");
    expect(shell?.style.borderColor).toBe("var(--decision-card-tint-neutral-border)");
  });

  it("renders no accent for an interaction kind outside the three native decision types, even when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingSuggestedTasksInteraction);
    expect(el.querySelector("[data-decision-accent-type]")).toBeNull();
  });

  // MON-1410 (Sakura, round 3): the whole shell (bg + full perimeter border,
  // same colour on all four sides) tinted by the decision's typology hue —
  // the uniform border is the typology marker, no stronger left-edge override.
  it("tints the whole shell (bg + uniform border) by hue for a pending decision card", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction);
    const shell = el.querySelector('[data-decision-accent-type="grill_question"]') as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.style.backgroundColor).toBe("var(--decision-card-tint-blue-bg)");
    expect(shell?.style.borderColor).toBe("var(--decision-card-tint-blue-border)");
  });

  it("keeps the systematic status shell (no hue tint) once a decision is resolved", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard({ ...genericPendingRequestConfirmationInteraction, status: "accepted" });
    const shell = el.querySelector('[data-decision-accent-type="gate_confirmation"]') as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.style.backgroundColor).toBe("");
    expect(shell?.style.borderColor).toBe("");
    // The left-edge accent still names the typology on a resolved card.
    expect(shell?.style.borderLeftColor).toBe("var(--status-task-todo)");
  });

  // MON-1410 reopened (Sakura, round 6): this is the exact bug Antoine found
  // live on `/MON/decisions` and in the thread — the Decisions page and a
  // pending card always render with presentationVariant="coordinator-decision"
  // (client.tsx), and this path used to apply only a border-l-4 rail,
  // never the bg+border tint, so the typology colour never actually reached
  // either real surface despite passing non-regression tests above (which
  // never exercised this variant).
  it("MON-1410 round 6: tints the full shell for a pending coordinator-decision card too, not just a rail", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction, "coordinator-decision");
    const shell = el.querySelector('[data-decision-accent-type="grill_question"]') as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.className).not.toContain("border-l-4");
    expect(shell?.style.backgroundColor).toBe("var(--decision-card-tint-cyan-bg)");
    expect(shell?.style.borderColor).toBe("var(--decision-card-tint-cyan-border)");
  });

  it("passes the decision hue to the nested question panel and its lettered choices", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction, "coordinator-decision-nested");
    const shell = el.querySelector('[data-decision-accent-type="grill_question"]') as HTMLElement;
    expect(shell.style.getPropertyValue("--decision-choice-hue")).toBe("var(--decision-hue-cyan)");
    const options = [...shell.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(options.length).toBeGreaterThan(1);
    expect(options[0]?.hasAttribute("data-decision-choice")).toBe(true);
    expect(options[0]?.querySelector('[data-letter="A"]')?.className).toContain("border");
  });

  it("colors canonical question-set choices without losing their framed letters", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const interaction = {
      ...pendingAskUserQuestionsInteraction,
      payload: {
        ...pendingAskUserQuestionsInteraction.payload,
        questionSet: {
          schema: "paperclip.question_set.v1" as const,
          questions: [{ id: "choice", prompt: "Choose", required: true, answerMode: "single_select" as const, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }],
        },
      },
    };
    const el = renderCard(interaction, "coordinator-decision-nested");
    const choice = el.querySelector<HTMLButtonElement>('[role="radio"]');
    expect(choice?.hasAttribute("data-decision-choice")).toBe(true);
    expect(choice?.querySelector('[data-letter="A"]')?.className).toContain("border");
  });

  it("falls back to the thin left rail for a coordinator-decision card when the setting is disabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: false,
      colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction, "coordinator-decision");
    expect(el.querySelector("[data-decision-accent-type]")).toBeNull();
  });

  // MON-1410 reopened round 9 (Antoine, 10/12): on the Decisions page the row
  // (`DecisionCard`, page.tsx) already draws the full tinted shell + title;
  // this component used to draw the exact same shell + title again inside
  // it ("deux superpositions de cartes violettes [...] avant d'avoir les
  // [...] choix des options"). `coordinator-decision-nested` must skip its
  // own box styling and its own title, while still rendering the actual
  // answer content (so only the page row's single tinted frame is visible).
  it("MON-1410 round 9: coordinator-decision-nested skips its own shell and title", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingRequestItemVerdictsInteraction, "coordinator-decision-nested");
    const shell = el.querySelector("[data-decision-accent-type]") as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell?.style.backgroundColor).toBe("");
    expect(shell?.style.borderColor).toBe("");
    expect(shell?.className).not.toContain("rounded-2xl");
    expect(shell?.className).not.toContain("border-l-4");
    // The outer `DecisionCard` row already shows the title — no second one here.
    expect(shell?.querySelector('[data-decision-prompt]')).toBeNull();
    // The actual verdict content (items + Approve/Reject) still renders.
    expect(el.querySelectorAll("button").length).toBeGreaterThan(0);
  });
});
