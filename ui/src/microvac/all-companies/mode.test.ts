// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_COMPANIES_PREFIX,
  allCompaniesPath,
  allCompaniesTargetFor,
  companyTargetFromAll,
  classifyAllCompaniesRoute,
  companyPathSegments,
  isAllCompaniesPrefix,
  readAllCompaniesMode,
  resolveCompanyRouteInAllMode,
  writeAllCompaniesMode,
} from "./mode";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  };
}

describe("the All companies URL token", () => {
  it("can never be a company prefix, which holds letters only", () => {
    expect(ALL_COMPANIES_PREFIX).not.toMatch(/^[A-Z]+$/);
    expect(isAllCompaniesPrefix("all-companies")).toBe(true);
    expect(isAllCompaniesPrefix("ALL")).toBe(false);
    expect(isAllCompaniesPrefix(undefined)).toBe(false);
  });

  it("builds a board path under the token", () => {
    expect(allCompaniesPath("/issues?q=x")).toBe("/ALL-COMPANIES/issues?q=x");
    expect(allCompaniesPath("")).toBe("/ALL-COMPANIES/dashboard");
  });

  it("reads the board segments after the prefix", () => {
    expect(companyPathSegments("/ALL-COMPANIES/inbox/mine")).toEqual(["inbox", "mine"]);
    expect(companyPathSegments("/MON/issues/MON-12/")).toEqual(["issues", "MON-12"]);
  });
});

describe("pages under the All companies token", () => {
  it.each([
    [[], "dashboard"],
    [["dashboard"], "dashboard"],
    [["home"], "home"],
    [["inbox"], "inbox"],
    [["inbox", "mine"], "inbox"],
    [["issues"], "issues"],
    [["tasks"], "issues"],
    [["decisions"], "decisions"],
    [["blocked"], "blocked"],
    [["goals"], "goals"],
    [["issues", "MON-12"], "item"],
    [["goals", "g1"], "item"],
    [["agents"], "pick-company"],
    [["settings", "general"], "pick-company"],
    [["projects"], "pick-company"],
    [["routines"], "pick-company"],
    [["apps"], "pick-company"],
  ] as const)("%j is %s", (segments, kind) => {
    expect(classifyAllCompaniesRoute([...segments])).toBe(kind);
  });
});

describe("company pages while the All companies mode is on", () => {
  it("brings a section page reached in the app back under the token", () => {
    expect(resolveCompanyRouteInAllMode(["issues"], "", { coldLoad: false })).toEqual({ redirectTo: "/ALL-COMPANIES/issues" });
    expect(resolveCompanyRouteInAllMode(["inbox", "mine"], "?tab=1", { coldLoad: false })).toEqual({ redirectTo: "/ALL-COMPANIES/inbox/mine?tab=1" });
    expect(resolveCompanyRouteInAllMode(["agents"], "", { coldLoad: false })).toEqual({ redirectTo: "/ALL-COMPANIES/agents" });
  });

  it("leaves the mode when a company section page is opened directly", () => {
    expect(resolveCompanyRouteInAllMode(["issues"], "", { coldLoad: true })).toEqual({ leaveMode: true });
  });

  it("keeps an item page on its company and stays in the mode", () => {
    expect(resolveCompanyRouteInAllMode(["issues", "MON-12"], "", { coldLoad: false })).toEqual({ item: true });
    expect(resolveCompanyRouteInAllMode(["issues", "MON-12"], "", { coldLoad: true })).toEqual({ item: true });
    expect(resolveCompanyRouteInAllMode(["agents", "ceo", "runs"], "", { coldLoad: false })).toEqual({ item: true });
  });
});

describe("the company menu", () => {
  it("opens « All companies » on the same section when it has a mixed page", () => {
    expect(allCompaniesTargetFor("/MON/issues")).toBe("/ALL-COMPANIES/issues");
    expect(allCompaniesTargetFor("/MON/issues/MON-12")).toBe("/ALL-COMPANIES/issues");
    expect(allCompaniesTargetFor("/MON/inbox/mine")).toBe("/ALL-COMPANIES/inbox/mine");
    expect(allCompaniesTargetFor("/MON/decisions")).toBe("/ALL-COMPANIES/decisions");
    expect(allCompaniesTargetFor("/MON/home")).toBe("/ALL-COMPANIES/home");
    expect(allCompaniesTargetFor("/MON/agents/all")).toBe("/ALL-COMPANIES/dashboard");
  });

  it("opens the same page in the picked company when leaving « All companies »", () => {
    expect(companyTargetFromAll("/ALL-COMPANIES/issues", "?q=x", "ENG")).toBe("/ENG/issues?q=x");
    expect(companyTargetFromAll("/ALL-COMPANIES/agents", "", "ENG")).toBe("/ENG/agents");
    expect(companyTargetFromAll("/ALL-COMPANIES/home", "", "ENG")).toBe("/ENG/home");
    expect(companyTargetFromAll("/ALL-COMPANIES", "", "ENG")).toBe("/ENG/dashboard");
    expect(companyTargetFromAll("/MON/issues", "", "ENG")).toBeNull();
  });
});

describe("the remembered selection", () => {
  const original = globalThis.localStorage;
  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });

  it("survives a reload and can be cleared", () => {
    Object.defineProperty(globalThis, "localStorage", { value: memoryStorage(), configurable: true });
    expect(readAllCompaniesMode()).toBe(false);
    writeAllCompaniesMode(true);
    expect(readAllCompaniesMode()).toBe(true);
    writeAllCompaniesMode(false);
    expect(readAllCompaniesMode()).toBe(false);
  });

  it("is off when storage is unavailable", () => {
    Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true });
    expect(readAllCompaniesMode()).toBe(false);
    expect(() => writeAllCompaniesMode(true)).not.toThrow();
  });
});
