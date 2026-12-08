// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { AttentionItem, Company } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BreadcrumbProvider } from "@/context/BreadcrumbContext";
import { AllCompaniesDecisionsPage } from "./pages";

const monolith = { id: "c1", name: "Monolith", issuePrefix: "MON", status: "active", logoUrl: null } as Company;
const engawa = { id: "c2", name: "Engawa", issuePrefix: "ENG", status: "active", logoUrl: null } as Company;

const companyState = vi.hoisted(() => ({
  companies: [] as Company[],
  selectedCompanyId: null as string | null,
  setSelectedCompanyId: () => {},
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => companyState,
}));

const decisionsState = vi.hoisted(() => ({ items: [] as AttentionItem[] }));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    allCompaniesApi: {
      ...actual.allCompaniesApi,
      decisions: () => Promise.resolve({ items: decisionsState.items, nextOffset: null }),
    },
  };
});

function item(id: string, companyId: string, title: string): AttentionItem {
  return {
    id,
    companyId,
    whyNow: `why-${id}`,
    subject: { kind: "issue", title, identifier: id, href: null },
  } as unknown as AttentionItem;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function render() {
  const client = new QueryClient();
  flushSync(() => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BreadcrumbProvider>
            <AllCompaniesDecisionsPage />
          </BreadcrumbProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 5; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
  }
}

describe("the all-companies decisions page grouping", () => {
  beforeEach(() => {
    companyState.companies = [monolith, engawa];
    decisionsState.items = [
      item("MON-1", "c1", "Monolith decision"),
      item("ENG-9", "c2", "Engawa decision"),
    ];
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("lists every company's decisions flat by default", async () => {
    await render();
    expect(container.querySelectorAll("[data-decision-row]").length).toBe(2);
    expect(container.querySelector("[data-decision-group-company]")).toBeNull();
  });

  it("groups decisions by company once the toggle is selected", async () => {
    await render();
    const toggle = container.querySelector('[data-decisions-group-by="company"]');
    expect(toggle).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    const groups = container.querySelectorAll("[data-decision-group-company]");
    expect(groups.length).toBe(2);
    expect([...groups].map((group) => group.getAttribute("data-decision-group-company")).sort()).toEqual(["ENG", "MON"]);
  });

  it("answers a decision in place without leaving the page", async () => {
    await render();
    expect(container.querySelector('[data-decision-row-answer="MON-1"]')).toBeNull();
    const toggle = container.querySelector('[data-decision-row-toggle="MON-1"]');
    expect(toggle).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    expect(container.querySelector('[data-decision-row-answer="MON-1"]')).not.toBeNull();
    flushSync(() => (toggle as HTMLButtonElement).click());
    expect(container.querySelector('[data-decision-row-answer="MON-1"]')).toBeNull();
  });
});
