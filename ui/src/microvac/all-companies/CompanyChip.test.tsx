// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { Company } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { AllCompaniesTaskCompanyPicker } from "./AllCompaniesTaskCompanyPicker";
import { CompanyChip } from "./CompanyChip";
import { ALL_COMPANIES_STORAGE_KEY, writeAllCompaniesMode } from "./mode";

const companyState = vi.hoisted(() => ({
  companies: [] as Company[],
  selectedCompanyId: "c2" as string | null,
  setSelectedCompanyId: (id: string) => {
    companyState.selectedCompanyId = id;
  },
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => companyState,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(node: React.ReactNode) {
  flushSync(() => root.render(node));
}

describe("company chip and new task company", () => {
  beforeEach(() => {
    localStorage.removeItem(ALL_COMPANIES_STORAGE_KEY);
    companyState.companies = [
      { id: "c1", name: "Monolith", issuePrefix: "MON", status: "active", logoUrl: null } as Company,
      { id: "c2", name: "Engawa", issuePrefix: "ENG", status: "active", logoUrl: null } as Company,
    ];
    companyState.selectedCompanyId = "c2";
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("shows the company's task prefix and keeps the name for hover", () => {
    render(<CompanyChip company={companyState.companies[0]} />);
    const chip = container.querySelector("[data-company-chip]");
    expect(chip?.textContent).toContain("MON");
    expect(chip?.getAttribute("title")).toBe("Monolith");
  });

  it("asks for no company outside the All companies mode", () => {
    render(<AllCompaniesTaskCompanyPicker />);
    expect(container.querySelector("[data-new-task-company]")).toBeNull();
  });

  it("starts on the company used last in the All companies mode", async () => {
    writeAllCompaniesMode(true);
    await i18n.changeLanguage("fr");
    try {
      render(<AllCompaniesTaskCompanyPicker />);
      const picker = container.querySelector("[data-new-task-company]");
      expect(picker?.getAttribute("data-new-task-company")).toBe("ENG");
      expect(picker?.getAttribute("aria-label")).toBe("Company");
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
