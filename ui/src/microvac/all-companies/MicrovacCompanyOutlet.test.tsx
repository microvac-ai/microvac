// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Company } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MicrovacCompanyOutlet } from "./MicrovacCompanyOutlet";
import { ALL_COMPANIES_STORAGE_KEY, readAllCompaniesMode, writeAllCompaniesMode } from "./mode";

vi.mock("./pages", () => ({
  AllCompaniesDashboardPage: () => <p>all-dashboard</p>,
  AllCompaniesInboxPage: () => <p>all-inbox</p>,
  AllCompaniesTasksRoute: () => <p>all-issues</p>,
  AllCompaniesDecisionsPage: () => <p>all-decisions</p>,
  AllCompaniesBlockedPage: () => <p>all-blocked</p>,
  AllCompaniesGoalsPage: () => <p>all-goals</p>,
  AllCompaniesPickCompanyPage: ({ segments }: { segments: string[] }) => <p>pick-company:{segments.join("/")}</p>,
  AllCompaniesItemBanner: ({ company }: { company: Company | null }) => <p>banner:{company?.issuePrefix}</p>,
}));

// Microvac: the all-companies home is now a page slot (MON-1843, ADR 0040)
// occupied by a plugin in production; here it is mocked like
// App.report-routes.test.tsx, since loading the real plugin kernel is out of
// scope for this routing test.
vi.mock("@/microvac/pages/PageSlot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/microvac/pages/PageSlot")>()),
  PageSlot: ({ slot }: { slot: string }) => <p data-testid="page-slot">slot:{slot}</p>,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const monolith = { id: "c1", name: "Monolith", issuePrefix: "MON", status: "active" } as Company;
const companies = [monolith];

function Shell() {
  const location = useLocation();
  const prefix = location.pathname.split("/").filter(Boolean)[0];
  const matched = companies.find((company) => company.issuePrefix === prefix?.toUpperCase()) ?? null;
  return (
    <>
      <MicrovacCompanyOutlet companyPrefix={prefix} matchedCompany={matched} />
      <output data-testid="path">{location.pathname}</output>
    </>
  );
}

let container: HTMLDivElement;
let root: Root;

async function render(entries: string[]) {
  flushSync(() => {
    root.render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
          <Route path=":companyPrefix/*" element={<Shell />}>
            <Route path="*" element={<p>upstream-page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  });
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => undefined);
  }
}

const text = () => container.textContent ?? "";

describe("the board outlet with the All companies mode", () => {
  beforeEach(() => {
    localStorage.removeItem(ALL_COMPANIES_STORAGE_KEY);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("renders the mixed page under the token and remembers the mode", async () => {
    await render(["/ALL-COMPANIES/issues"]);
    expect(text()).toContain("all-issues");
    expect(readAllCompaniesMode()).toBe(true);
  });

  it("opens the blocked listing on the actual all-companies route", async () => {
    await render(["/ALL-COMPANIES/blocked"]);
    expect(text()).toContain("all-blocked");
    expect(text()).not.toContain("pick-company");
  });

  it("opens the macro home's page slot on the all-companies home route (MON-1636, MON-1843)", async () => {
    await render(["/ALL-COMPANIES/home"]);
    expect(text()).toContain("slot:home-all-companies");
  });

  it("asks for a company on a company-only page", async () => {
    await render(["/ALL-COMPANIES/agents"]);
    expect(text()).toContain("pick-company:agents");
  });

  it("hands an item page to the upstream route", async () => {
    await render(["/ALL-COMPANIES/issues/MON-12"]);
    expect(text()).toContain("upstream-page");
  });

  it("shows a company's own pages untouched when the mode is off", async () => {
    await render(["/MON/issues"]);
    expect(text()).toContain("upstream-page");
    expect(text()).not.toContain("banner");
  });

  it("keeps the mode and shows the company above an item page", async () => {
    writeAllCompaniesMode(true);
    await render(["/ALL-COMPANIES/issues", "/MON/issues/MON-12"]);
    expect(text()).toContain("banner:MON");
    expect(text()).toContain("upstream-page");
    expect(readAllCompaniesMode()).toBe(true);
  });

  it("brings a section page reached in the app back under the token", async () => {
    writeAllCompaniesMode(true);
    await render(["/MON/issues/MON-12", "/MON/goals"]);
    expect(container.querySelector("[data-testid=path]")?.textContent).toBe("/ALL-COMPANIES/goals");
    expect(text()).toContain("all-goals");
  });

  it("leaves the mode when a company page is opened directly", async () => {
    writeAllCompaniesMode(true);
    await render(["/MON/issues"]);
    expect(text()).toContain("upstream-page");
    expect(readAllCompaniesMode()).toBe(false);
  });
});
