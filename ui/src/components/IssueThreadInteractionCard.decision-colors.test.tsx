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

function renderCard(interaction: IssueThreadInteraction) {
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
            <IssueThreadInteractionCard interaction={interaction} />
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

describe("IssueThreadInteractionCard decision-type colour dot (MON-1244)", () => {
  it("renders no accent dot when the company setting is disabled (default)", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: false,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction);
    expect(el.querySelector('[data-testid="interaction-status-badge"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="decision-type-color-dot"]').length).toBe(0);
  });

  it("renders the configured accent dot for a grill question when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "red", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingAskUserQuestionsInteraction);
    const dot = el.querySelector('[data-testid="decision-type-color-dot"]') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot?.style.backgroundColor).toBe("var(--status-task-blocked)");
  });

  it("renders the configured accent dot for a gate confirmation when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "green", artifact_validation: "violet" },
    };
    const el = renderCard(genericPendingRequestConfirmationInteraction);
    const dot = el.querySelector('[data-testid="decision-type-color-dot"]') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot?.style.backgroundColor).toBe("var(--status-task-done)");
  });

  it("renders the configured accent dot for an artifact validation when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "neutral" },
    };
    const el = renderCard(pendingRequestItemVerdictsInteraction);
    const dot = el.querySelector('[data-testid="decision-type-color-dot"]') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot?.style.backgroundColor).toBe("var(--status-task-backlog)");
  });

  it("renders no dot for an interaction kind outside the three native decision types, even when enabled", () => {
    companyMock.decisionTypeColorPrefs = {
      enabled: true,
      colors: { grill_question: "blue", gate_confirmation: "amber", artifact_validation: "violet" },
    };
    const el = renderCard(pendingSuggestedTasksInteraction);
    expect(el.querySelectorAll('[data-testid="decision-type-color-dot"]').length).toBe(0);
  });
});
