// @vitest-environment jsdom

import { act as reactAct } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { pendingAskUserQuestionsInteraction, issueThreadInteractionFixtureMeta } from "../fixtures/issueThreadInteractionFixtures";
import { allCompaniesQueryKeys } from "../microvac/all-companies/api";
import { ThemeProvider } from "../context/ThemeContext";
import { TooltipProvider } from "./ui/tooltip";

const apiMocks = vi.hoisted(() => ({
  listInteractions: vi.fn(),
  respondToInteraction: vi.fn(),
}));

vi.mock("../api/issues", () => ({
  issuesApi: {
    listInteractions: apiMocks.listInteractions,
    respondToInteraction: apiMocks.respondToInteraction,
  },
}));

vi.mock("../context/CompanyContext", async (importOriginal) => ({
  ...await importOriginal<typeof import("../context/CompanyContext")>(),
  useCompany: () => ({ selectedCompany: null, selectedCompanyId: null, companies: [] }),
}));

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

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) await act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.clearAllMocks();
});

describe("AttentionInteractionResolver inline answer (MON-1578)", () => {
  it("drops a question from the real all-companies decisions list after an inline submit, without a manual refresh", async () => {
    const { companyId, issueId } = issueThreadInteractionFixtureMeta;
    const interaction = pendingAskUserQuestionsInteraction;

    apiMocks.listInteractions.mockResolvedValue([interaction]);

    const answered = { ...interaction, status: "answered" as const };
    apiMocks.respondToInteraction.mockResolvedValue(answered);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    // The all-companies decisions list is a cache this card does not render
    // but must still invalidate on a real submit — exactly the surface
    // MON-1578 reported as stale.
    let allCompaniesFetches = 0;
    const allCompanies = new QueryObserver(queryClient, {
      queryKey: allCompaniesQueryKeys.decisions,
      queryFn: async () => {
        allCompaniesFetches += 1;
        return {
          items: allCompaniesFetches === 1 ? [{ id: interaction.id }, { id: "unrelated" }] : [{ id: "unrelated" }],
          nextOffset: null,
        };
      },
    });
    const unsubscribeAllCompanies = allCompanies.subscribe(() => {});

    const { AttentionInteractionResolver } = await import("./AttentionInteractionResolver");

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <ThemeProvider>
              <AttentionInteractionResolver companyId={companyId} issueId={issueId} interactionId={interaction.id} />
            </ThemeProvider>
          </TooltipProvider>
        </QueryClientProvider>,
      );
    });

    await vi.waitFor(() => expect(allCompanies.getCurrentResult().data?.items).toHaveLength(2), { timeout: 10000 });

    await vi.waitFor(
      () => {
        if (!container?.querySelector('[role="radio"]')) {
          throw new Error(`question not rendered yet; html=${container?.innerHTML}`);
        }
      },
      { timeout: 8000 },
    );

    // Answer both questions by picking the first option/choice, exactly as an
    // operator clicking through the real card would.
    const radio = container.querySelector<HTMLButtonElement>('[role="radio"]')!;
    await act(() => radio.click());
    const checkbox = container.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    await act(() => checkbox.click());

    const submitButton = Array.from(container.querySelectorAll("button")).find((button) =>
      /send answers|submit answers/i.test(button.textContent ?? ""),
    );
    expect(submitButton).toBeTruthy();
    await vi.waitFor(() => expect(submitButton!.disabled).toBe(false));

    await act(() => submitButton!.click());

    await vi.waitFor(() => expect(apiMocks.respondToInteraction).toHaveBeenCalledTimes(1));

    // The card never queries allCompaniesQueryKeys.decisions itself: the
    // only way this list drops the answered item is the mutation's
    // onSuccess path invalidating it through invalidateInteractionRecordViews.
    await vi.waitFor(() =>
      expect(allCompanies.getCurrentResult().data?.items).toEqual([{ id: "unrelated" }]),
    );
    expect(allCompaniesFetches).toBeGreaterThanOrEqual(2);

    unsubscribeAllCompanies();
    queryClient.clear();
  }, 20000);
});
